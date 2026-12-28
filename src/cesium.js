import "cesium/Build/Cesium/Widgets/widgets.css";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

window.CESIUM_BASE_URL = "/cesium/";

const Cesium = await import("cesium");

// Cesium access token
Cesium.Ion.defaultAccessToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6Ii1YM2lxREdidk1mN21OTFQiLCJqdGkiOiI5N2RhYzVmNy1mY2Q5LTQ1OTEtOGMzNy0yODEyNDQ4MjM3OWIiLCJpZCI6NTc1MTQzLCJpc3MiOiJodHRwczovL2FwaS5jZXNpdW0uY29tIiwiYXVkIjoidW5kZWZpbmVkX2RlZmF1bHQiLCJpYXQiOjE3OTgyMzI0ODV9.XsLaU8kj_7MZQ5Fl40sPxCT9VkjLis3PyY6htrVWM9Q";

// Load real geographical terrain
const terrainProvider = await Cesium.createWorldTerrainAsync({
    requestVertexNormals: true
});

// Initialise viewer
const viewer = new Cesium.Viewer("cesiumContainer", {
    terrainProvider: terrainProvider,
    baseLayerPicker: false,
    baseLayer: Cesium.ImageryLayer.fromWorldImagery(),
    animation: false,
    timeline: false,
    shadows: true
});

viewer.scene.globe.depthTestAgainstTerrain = true;

// Load exported DINO tree data
const response = await fetch("/cesium_trees.json");
const data = await response.json();

// Calculate the original GLB model height
const gltf = await new GLTFLoader().loadAsync("https://pub-103138d8ecdf4688a27c36dc45445a48.r2.dev/tree_fixed.glb");
gltf.scene.updateMatrixWorld(true);

const bounds = new THREE.Box3().setFromObject(gltf.scene);
const modelHeight = bounds.max.y - bounds.min.y;

// Extract real terrain elevations
const positions = data.trees.map(tree =>
    Cesium.Cartographic.fromDegrees(
        tree.longitude,
        tree.latitude
    )
);

await Cesium.sampleTerrainMostDetailed(
    terrainProvider,
    positions
);

// Add individual 3D trees
data.trees.forEach((tree, i) => {

    const groundHeight = positions[i].height;

    if (!Number.isFinite(groundHeight)) return;

    const scale = tree.height / modelHeight;

    const position = Cesium.Cartesian3.fromDegrees(
        tree.longitude,
        tree.latitude,
        groundHeight - bounds.min.y * scale
    );

    viewer.entities.add({
        name: `Candidate Tree ${tree.id}`,
        position: position,
        description: `
            Estimated height: ${tree.height.toFixed(2)} m<br>
            Estimated crown diameter: ${tree.width.toFixed(2)} m<br>
            Source: DINO CHMv2
        `,
        orientation: Cesium.Transforms.headingPitchRollQuaternion(
            position,
            new Cesium.HeadingPitchRoll(i * 2.39996, 0, 0)
        ),
      model: {
    uri: "https://pub-103138d8ecdf4688a27c36dc45445a48.r2.dev/tree_fixed.glb",
    scale: scale,
    incrementallyLoadTextures: false,
    shadows: Cesium.ShadowMode.ENABLED,
    imageBasedLightingFactor: new Cesium.Cartesian2(1.0, 0.0)
}
    });
});

// Zoom to the forest
await viewer.zoomTo(
    viewer.entities,
    new Cesium.HeadingPitchRange(
        0,
        Cesium.Math.toRadians(-35),
        300
    )
);

console.log(`${viewer.entities.values.length} trees rendered`);
