npm run dev
mkdir -p omsk-3d/src/{core,city,environment,interaction,ui,data}
cd omsk-3d

touch index.html package.json
touch src/main.js
touch src/core/SceneManager.js src/core/LoadingManager.js
touch src/city/CityBuilder.js src/city/BuildingFactory.js src/city/RoadNetwork.js src/city/Vegetation.js src/city/River.js
touch src/environment/DayNightCycle.js src/environment/Skybox.js
touch src/interaction/Picker.js src/interaction/CameraController.js src/interaction/LayerManager.js
touch src/ui/SidePanel.js src/ui/SearchFilter.js src/ui/Markers.js
touch src/data/omskData.js

echo "✅ Структура создана. Теперь откройте файлы и вставьте код из чата."