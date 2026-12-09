import { strToU8, zipSync } from 'fflate'
import type { Block } from './screeningReport'

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
function escape(value:string) {
  return Array.from(value,char=>{
    const n = char.codePointAt(0)!
    return n===9 || n===10 || n===13 || n>=32 && n<=0xd7ff || n>=0xe000 && n<=0xfffd || n>=0x10000 ? char : ''
  }).join('').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}
function paragraph(value:string,size=20,bold=false) {
  return value.split(/\r\n|[\r\n]/).map(line=>'<w:p><w:pPr>'+(bold?'<w:keepNext/>':'')+'<w:spacing w:after="65"/></w:pPr><w:r><w:rPr>'+(bold?'<w:b/>':'')+'<w:sz w:val="'+size+'"/></w:rPr><w:t xml:space="preserve">'+escape(line)+'</w:t></w:r></w:p>').join('')
}
function render(block:Block) {
  if (block.kind!=='table') return paragraph(block.value,block.kind==='title'?34:block.kind==='heading'?25:20,block.kind!=='paragraph')
  const widths = block.widths.map(p=>p*94)
  return '<w:tbl><w:tblPr><w:tblStyle w:val="ReportTable"/><w:tblW w:w="9400" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>'+
    widths.map(w=>'<w:gridCol w:w="'+w+'"/>').join('')+'</w:tblGrid>'+block.rows.map((row,i)=>{
      const header = block.header && i===0
      return '<w:tr>'+(header?'<w:trPr><w:tblHeader/></w:trPr>':'')+row.map((cell,j)=>'<w:tc><w:tcPr><w:tcW w:w="'+widths[j]+'" w:type="dxa"/>'+
        (header || !block.header && j%2===0?'<w:shd w:val="clear" w:fill="EEEEEE"/>':'')+'</w:tcPr>'+paragraph(cell)+'</w:tc>').join('')+'</w:tr>'
    }).join('')+'</w:tbl>'
}
const borders = ['top','left','bottom','right','insideH','insideV'].map(edge=>'<w:'+edge+' w:val="single" w:sz="4" w:color="999999"/>').join('')
const relationship = (type:string,target:string)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+type+'" Target="'+target+'"/></Relationships>'
export function screeningDocx(blocks:Block[]) {
  const parts = {
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="'+mime+'document.main+xml"/><Override PartName="/word/styles.xml" ContentType="'+mime+'styles+xml"/></Types>',
    '_rels/.rels':relationship('officeDocument','word/document.xml'),
    'word/_rels/document.xml.rels':relationship('styles','styles.xml'),
    'word/styles.xml':'<w:styles xmlns:w="'+word+'"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="ＭＳ 明朝"/><w:lang w:val="en-US" w:eastAsia="ja-JP"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="table" w:styleId="ReportTable"><w:name w:val="Report Table"/><w:tblPr><w:tblBorders>'+borders+'</w:tblBorders></w:tblPr></w:style></w:styles>',
    'word/document.xml':'<w:document xmlns:w="'+word+'"><w:body>'+blocks.map(render).join('')+'<w:sectPr><w:pgSz w:w="11906" w:h="16838" w:orient="portrait"/><w:pgMar w:top="1080" w:right="1253" w:bottom="1080" w:left="1253" w:header="540" w:footer="540" w:gutter="0"/></w:sectPr></w:body></w:document>',
  }
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name,xml])=>[name,strToU8(declaration+xml)])))
}
