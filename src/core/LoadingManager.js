/**
 * Обёртка для загрузки внешних ресурсов с обработкой ошибок.
 * Используется для glTF/GLB, JSON и других асинхронных данных.
 */
import { SceneLoader } from '@babylonjs/core';

export class LoadingManager {
  /**
   * Загружает glTF/GLB-модель.
   * @param {Scene} scene
   * @param {string} baseUrl — папка (например, '/models/')
   * @param {string} filename — имя файла (например, 'building.glb')
   * @returns {Promise<Array<AbstractMesh>>}
   */
  static async loadGLTF(scene, baseUrl, filename) {
    try {
      const result = await SceneLoader.ImportMeshAsync('', baseUrl, filename, scene);
      return result.meshes;
    } catch (err) {
      console.error(`Не удалось загрузить модель ${filename}:`, err);
      throw new Error(`Ошибка загрузки модели «${filename}». Проверьте путь и формат файла.`);
    }
  }

  /**
   * Загружает JSON-файл (например, GeoJSON).
   * @param {string} url
   * @returns {Promise<any>}
   */
  static async loadJSON(url) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (err) {
      console.error(`Не удалось загрузить JSON ${url}:`, err);
      throw new Error(`Ошибка загрузки данных из «${url}».`);
    }
  }
}