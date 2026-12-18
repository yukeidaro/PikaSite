// Turf's buffer adapter uses only these three classes. Bundle their ES modules
// from the same JSTS version instead of the pre-transpiled ES5 distribution.
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js'
import GeoJSONReader from 'jsts/org/locationtech/jts/io/GeoJSONReader.js'
import GeoJSONWriter from 'jsts/org/locationtech/jts/io/GeoJSONWriter.js'

export default { BufferOp, GeoJSONReader, GeoJSONWriter }
