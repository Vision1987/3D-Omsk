/**
 * Точка входа приложения.
 * Загружает OSM-выгрузку, строит реальный город, подключает интерактивность и UI.
 */
import { Vector3 } from '@babylonjs/core';
import { SceneManager } from './core/SceneManager.js';
import {
  loadCityData, loadOptionalGeoJSON, loadRoofRecognition, loadFacadeRecognition,
  loadSeriesRecognition, loadTerrainData,
  ROADS_URL, RAILWAYS_URL, EMBANKMENTS_URL, WATER_URL, ROOFS_URL, FACADES_URL, SERIES_URL, TERRAIN_URL,
} from './data/OsmLoader.js';
import { applyRoofRecognition, applyFacadeRecognition, applySeriesRecognition } from './data/buildingModel.js';
import { derivePoi } from './data/landmarks.js';
import { CityBuilder } from './city/CityBuilder.js';
import { MaterialCatalog } from './city/MaterialCatalog.js';
import { registerSeriesMaterials } from './city/seriesMaterials.js';
import { getSeriesDetailsMode } from './city/series/seriesSettings.js';
import { OmskBuildingMaterialPool } from '../scripts/OmskBuildingMaterialPool.ts';
import { DayNightCycle } from './environment/DayNightCycle.js';
import { SeasonController } from './environment/SeasonController.js';
import { CameraController } from './interaction/CameraController.js';
import { Picker } from './interaction/Picker.js';
import { LayerManager } from './interaction/LayerManager.js';
import { SidePanel } from './ui/SidePanel.js';
import { SearchFilter } from './ui/SearchFilter.js';
import { Markers } from './ui/Markers.js';
import { MapEditorManager } from './edit/MapEditorManager.js';
import { EditPanel } from './edit/EditPanel.js';

async function bootstrap() {
  const canvas = document.getElementById('renderCanvas');
  const loader = document.getElementById('loader');
  const loaderText = loader.querySelector('span');

  try {
    // 1. Сцена
    const sceneManager = new SceneManager(canvas);
    const scene = sceneManager.scene;

    // 2. Данные: реальная выгрузка OSM (дороги/вода опциональны)
    loaderText.textContent = 'Загрузка данных Омска…';
    const [cityData, roads, railways, embankments, water, roofRecognition, facadeRecognition, seriesRecognition, terrainData] = await Promise.all([
      loadCityData(),
      loadOptionalGeoJSON(ROADS_URL),
      loadOptionalGeoJSON(RAILWAYS_URL),
      loadOptionalGeoJSON(EMBANKMENTS_URL),
      loadOptionalGeoJSON(WATER_URL),
      loadRoofRecognition(ROOFS_URL),
      loadFacadeRecognition(FACADES_URL),
      loadSeriesRecognition(SERIES_URL),
      loadTerrainData(TERRAIN_URL),
    ]);
    if (roofRecognition) applyRoofRecognition(cityData.records, roofRecognition);
    if (facadeRecognition) applyFacadeRecognition(cityData.records, facadeRecognition);
    if (seriesRecognition) applySeriesRecognition(cityData.records, seriesRecognition);
    loaderText.textContent = 'Загрузка текстур…';
    const materialCatalog = await MaterialCatalog.load(scene);
    // Серийные фасады Омска: пул текстур /textures/omsk/<base>/ + скрытые материалы каталога.
    const seriesDetails = getSeriesDetailsMode(window.location.search);
    const seriesPool = new OmskBuildingMaterialPool(scene, '/textures/omsk', {
      wallVariant: seriesDetails === 'off' ? 'windowed' : 'plain',
    });
    registerSeriesMaterials(materialCatalog, seriesPool);
    const data = {
      ...cityData, roads, railways, embankments, water, materialCatalog, seriesPool, seriesDetails, terrain: terrainData,
    };

    // 3. Постройка города (chunked, с прогрессом)
    const cityBuilder = new CityBuilder(scene, data);
    const city = await cityBuilder.build((p) => {
      loaderText.textContent = `Построение города… ${Math.round(p * 100)}%`;
    });

    // 5. POI из именованных зданий выгрузки
    const poi = derivePoi(city.allObjects);
    const markers = new Markers(scene, poi, city.layers.markers);
    markers.create();

    // 6. Слои
    const layerManager = new LayerManager(scene, city);

    // 7. Камера: пресеты на реальные места
    const theater = poi.find((r) => r.name === 'Омский государственный академический театр драмы');
    const cameraController = new CameraController(scene, canvas, city.center, {
      city,
      streetTarget: theater
        ? new Vector3(theater.centroid.x, (Number(theater.baseElevation) || 0) + 10, theater.centroid.z)
        : city.center,
    });
    scene.activeCamera = cameraController.camera;

    // 7a. Освещение: небо/IBL/солнце/CSM/туман/пост-обработка после создания камеры
    // и до заморозки материалов на шаге 10.
    // Качество освещения: 'high' — максимум (CSM 2048/3 каскада, SSAO2, bloom, MSAA 4,
    // ReflectionProbe 256, SkyMaterial, PBR-туман); 'balanced'/'low'/'performance' — легче.
    // Пресеты заданы в QUALITY_PRESETS (src/environment/LightingManager.js).
    const dayNight = new DayNightCycle(scene, city, {
      camera: cameraController.camera,
      preset: 'brightSunnyDay',
      quality: 'high',
    });
    dayNight.init();
    sceneManager.pipeline = dayNight.lighting?.pipeline || null;

    // 8. Интерактивность: picking на слитых тайлах
    const sidePanel = new SidePanel(layerManager, (record) => cameraController.flyTo(record));
    let manager;
    let editPanel;
    const picker = new Picker(scene, city, {
      onClick: (record) => {
        if (manager.mode === 'edit') {
          if (manager.tool !== 'draw') manager.selectRecord(record);
        } else {
          sidePanel.show(record);
          cameraController.flyTo(record);
        }
      },
      onDeselect: () => {
        if (manager.mode === 'edit') manager.selectRecord(null);
        else sidePanel.hide();
      },
    });
    picker.attach();

    // 8a. Режим редактирования зданий (Edit Mode)
    manager = new MapEditorManager(scene, city, cameraController, {
      picker,
      markers,
      callbacks: {
        onModeChange: (editing) => {
          document.getElementById('edit-toggle').classList.toggle('active', editing);
          editPanel.setMode(editing);
          if (editing) sidePanel.hide();
        },
        onSelect: (record) => editPanel.show(record),
        onDeselect: () => editPanel.hide(),
        onRecordsChanged: () => {
          editPanel.updateStatus();
          searchFilter.refresh();
        },
      },
    });
    editPanel = new EditPanel(manager);
    document.getElementById('edit-toggle').addEventListener('click', () => {
      if (manager.mode === 'edit') manager.exitEdit();
      else manager.enterEdit();
    });

    // 9. UI: поиск по адресу/имени
    const searchFilter = new SearchFilter(city.allObjects, (filtered) => {
      picker.setSelectableObjects(filtered);
      markers.setVisible(filtered);
    }, (record) => {
      if (manager.mode === 'edit') manager.selectRecord(record);
      else sidePanel.show(record);
      cameraController.flyTo(record);
    });

    document.querySelectorAll('#camera-presets button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#camera-presets button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        cameraController.applyPreset(btn.dataset.preset);
      });
    });

    document.querySelectorAll('#lighting-presets button[data-lighting-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        dayNight.applyPreset(btn.dataset.lightingPreset);
        document.querySelectorAll('#lighting-presets button').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    const qualityButtons = document.querySelectorAll('#quality-presets button[data-quality]');
    const currentQuality = dayNight.lighting?.quality || 'high';
    qualityButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.quality === currentQuality);
      btn.addEventListener('click', () => {
        if (!dayNight.setQuality(btn.dataset.quality)) return;
        sceneManager.pipeline = dayNight.lighting?.pipeline || null;
        qualityButtons.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    const seasonController = new SeasonController(city);
    const seasonButtons = document.querySelectorAll('#season-presets button[data-season]');
    seasonButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.season === seasonController.getSeason());
      btn.addEventListener('click', () => {
        if (!seasonController.setSeason(btn.dataset.season)) return;
        seasonButtons.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    // 10. Логарифмический depth на всех материалах: городской масштаб (~10 км)
    // с обычным буфером даёт z-fighting между землёй, водой и дорогами.
    // Небо и фонари меняют цвет при смене дня/ночи — их оставляем размороженными,
    // иначе frozen-материал с UBO не обновляет параметры.
    const dynamicMaterials = new Set([
      dayNight.lighting?.skyMaterial,
      scene.getMaterialByName('mat_lamp'),
      city.terrain?.material,
      city.groundMaterial,
      city.waterLayer?.waterMat,
      ...(city.nightGlow ? city.nightGlow.materials : []),
    ].filter(Boolean));
    scene.materials.forEach((m) => {
      m.unfreeze();
      m.useLogarithmicDepth = true;
      if (!dynamicMaterials.has(m)) m.freeze();
    });

    // 11. Рендер-цикл
    sceneManager.start();
    loader.classList.add('hidden');

  } catch (err) {
    console.error('Ошибка инициализации:', err);
    if (loaderText) loaderText.textContent = 'Не удалось загрузить сцену';
    const errDiv = document.createElement('div');
    errDiv.className = 'error';
    errDiv.textContent = err.message || 'Неизвестная ошибка. Проверьте консоль.';
    loader.appendChild(errDiv);
  }
}

document.addEventListener('DOMContentLoaded', bootstrap);
