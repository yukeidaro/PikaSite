"""Build compact PikaSite shards from MLIT's A13 FY2015 downloads.
Run via uv run --with shapely --with pyogrio --with numpy scripts/prepare-forest.py CACHE OUTPUT [prefecture codes].
Only the three reference layers are processed. Do not distribute prefecture 33.
"""
import concurrent.futures, gzip, json, math, re, subprocess, sys, zipfile
from pathlib import Path
from collections import defaultdict
import numpy as np
import shapely as geo

SOURCE = "https://nlftp.mlit.go.jp/ksj/gml/data/A13/A13-15/A13-15_{}_GML.zip"
CODES = [f'{i:02}' for i in range(1, 48) if i != 33]

def fetch(code, cache):
    """Fetch the archive directory and shapefile range. Verify source CRCs before conversion."""
    prefix = cache / code
    def part(name, span):
        path = prefix.with_suffix(name)
        if not path.is_file():
            subprocess.run(['curl','-fsSL','--max-time','240','--retry','2','--range',span,
                            '-D',str(path)+'.hdr',SOURCE.format(code),'-o',str(path)+'.part'],check=True)
            path.with_suffix(name+'.part').replace(path)
        return path
    tail = part('.end','-65536') if code=='01' else part('.tail','-16384')
    size = int(re.search(r'bytes \d+-\d+/(\d+)',Path(str(tail)+'.hdr').read_text())[1])
    shift = size - tail.stat().st_size
    with zipfile.ZipFile(tail) as directory:
        members = [i for i in directory.infolist() if re.search(r'(08|09|10)\.(shp|dbf|shx)$',i.filename,re.I)]
        assert len(members)==(126 if code=="01" else 9), (code, directory.namelist())
        first, last = members[0].header_offset + shift, members[-1].header_offset + shift
        stop = min([i.header_offset+shift for i in directory.infolist() if i.header_offset+shift > last]+[shift])
    block = part('.block', f'{first}-{stop-1}')
    if block.stat().st_size!=stop-first:
        raise ValueError(f'{code} unexpected range length')
    with (prefix.with_suffix('.zip')).open('wb') as dest:
        dest.seek(first)
        with block.open('rb') as src:
            while data:=src.read(1<<20):
                dest.write(data)
        dest.seek(shift)
        dest.write(tail.read_bytes())
    return prefix.with_suffix('.zip')

def polygons(shape):
    if not shape.is_empty:
        if shape.geom_type == 'Polygon':
            yield shape
        elif shape.geom_type in ('GeometryCollection','MultiPolygon'):
            for part in shape.geoms:
                yield from polygons(part)

def pack(archive,code,output):
    import pyogrio
    cells=defaultdict(list)
    available=set()
    with zipfile.ZipFile(archive) as files:
        sources=sorted(name for name in files.namelist() if re.search(r'(08|09|10)\.shp$',name,re.I))
    for name in sources:
        layer=int(name[-6:-4])
        with zipfile.ZipFile(archive) as files:
            for suffix in (".dbf", ".shx", ".shp"):
                with files.open(name[:-4]+suffix) as entry:
                    while entry.read(1<<20):
                        pass
        _,_,shapes,fields=pyogrio.raw.read(f'/vsizip/{archive.resolve()}/{name}',columns=['FIS_YEAR'],encoding='CP932')
        if not len(shapes):
            continue
        available.add(layer)
        for start in range(0,len(shapes),1000):
            chunk=geo.from_wkb(shapes[start:start+1000])
            # ~6 m tolerance on 1:50,000 reference maps. Keep holes & small polygons.
            simpler=geo.simplify(chunk,0.00006,preserve_topology=True)
            for geom,year in zip(simpler,fields[0][start:]):
                if geom is None:
                    continue
                for poly in polygons(geom):
                    x0,y0,x1,y1=[math.floor(c*4) for c in poly.bounds]
                    for x in range(x0,x1+1):
                        for y in range(y0,y1+1):
                            part=poly if x0==x1 and y0==y1 else geo.clip_by_rect(poly,x/4,y/4,(x+1)/4,(y+1)/4)
                            if part.is_empty:
                                continue
                            if not part.is_valid:
                                part=geo.make_valid(part)
                            for p in polygons(geo.set_precision(part,1e-5)):
                                rings=[]
                                for ring in [p.exterior,*p.interiors]:
                                    # Coordinates in 1e-5 degrees, delta coded from [0,0] per ring.
                                    coords=np.rint(geo.get_coordinates(ring)*100000).astype(np.int32)
                                    coords[1:]-=coords[:-1]
                                    rings.append(coords.ravel().tolist())
                                cells[f'{x}-{y}'].append([layer,str(year or ''),rings])
    if not available:
        raise ValueError(f'No forest data for {code}')
    dest=output/code
    dest.mkdir(exist_ok=True,parents=True)
    size=0
    for key,values in cells.items():
        raw=json.dumps(values,separators=(',',':')).encode()
        data=gzip.compress(raw,compresslevel=6,mtime=0)
        (dest/(key+'.bin')).write_bytes(data)
        size+=len(data)
    info={'layers':sorted(available),'cells':sorted(cells)}
    (dest/'index.json').write_text(json.dumps(info,separators=(',',':'))+'\n')
    print(code,len(cells),sorted(available),size,flush=True)

def build(code,cache,output):
    pack(fetch(code,cache),code,output)

if __name__=='__main__':
    cache, output = map(Path,sys.argv[1:3])
    cache.mkdir(parents=True,exist_ok=True)
    output.mkdir(parents=True,exist_ok=True)
    codes=sys.argv[3:] or CODES
    if not set(codes).issubset(CODES):
        raise ValueError('Only the licensed 46 prefectures are supported')
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        jobs={pool.submit(build,k,cache,output):k for k in codes}
        for job in concurrent.futures.as_completed(jobs):
            if job.exception():
                print('ERROR',jobs[job],repr(job.exception()),flush=True)
    if any(job.exception() for job in jobs):
        sys.exit(1)
