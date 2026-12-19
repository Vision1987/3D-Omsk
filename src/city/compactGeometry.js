/**
 * Освобождение JS-памяти геометрии Babylon:
 * Buffer._data и Geometry._indices хранят исходные массивы; после загрузки
 * в GPU они не нужны в виде number[] (8 байт на число). Заменяем на
 * компактные Float32Array / Uint32Array (в 2 раза меньше и без JS-боксинга),
 * не пересоздавая GPU-буферы.
 */
export function compactMeshData(mesh) {
  const geom = mesh?.geometry;
  if (!geom) return;
  const buffers = geom._vertexBuffers;
  if (buffers) {
    for (const kind of Object.keys(buffers)) {
      const vb = buffers[kind];
      const dataBuffer = vb?._buffer;
      const data = dataBuffer?._data;
      if (Array.isArray(data)) {
        // Некоторые вершины могут быть double-массивами; GPU уже получил Float32.
        dataBuffer._data = new Float32Array(data);
      }
    }
  }
  if (Array.isArray(geom._indices)) {
    geom._indices = new Uint32Array(geom._indices);
  }
}

export function compactSceneGeometry(scene) {
  if (!scene?.meshes) return;
  for (const mesh of scene.meshes) compactMeshData(mesh);
}
