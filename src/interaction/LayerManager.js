/**
 * Управление слоями: скрытие, показ, изоляция.
 */
export class LayerManager {
  constructor(scene, city) {
    this.scene = scene;
    this.layers = city.layers;
    this.isolatedLayer = null;
  }

  toggleLayer(layerName, visible) {
    const layer = this.layers[layerName];
    if (!layer) {
      console.warn(`Слой «${layerName}» не найден`);
      return;
    }
    layer.setEnabled(visible);
  }

  isolateLayer(layerName) {
    // Сбрасываем предыдущую изоляцию
    if (this.isolatedLayer) {
      this._setAllLayersEnabled(true);
      this.isolatedLayer = null;
    }

    if (!layerName || !this.layers[layerName]) return;

    // Скрываем все, кроме выбранного
    Object.keys(this.layers).forEach(key => {
      this.layers[key].setEnabled(key === layerName);
    });
    this.isolatedLayer = layerName;
  }

  resetIsolation() {
    this._setAllLayersEnabled(true);
    this.isolatedLayer = null;
  }

  _setAllLayersEnabled(enabled) {
    Object.values(this.layers).forEach(layer => layer.setEnabled(enabled));
  }

  /**
   * Определяет слой по mesh (для кнопки «изолировать»).
   */
  getLayerNameForMesh(mesh) {
    let node = mesh.parent;
    while (node) {
      if (node.name.startsWith('layer_')) {
        return node.name.replace('layer_', '');
      }
      node = node.parent;
    }
    return null;
  }
}