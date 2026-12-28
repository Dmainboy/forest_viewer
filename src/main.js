import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Sky } from "three/addons/objects/Sky.js";
import { createTracker } from "./tracker.js";

// Load DINO-derived forest data
const response = await fetch("/forest.json");
if (!response.ok) throw new Error("forest.json could not be loaded");
const data = await response.json();

// Scene
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc4d9e8);
scene.fog = new THREE.FogExp2(0xc4d9e8, 0.0012);

// Camera
const camera = new THREE.PerspectiveCamera(
    55, window.innerWidth / window.innerHeight, 0.1, 10000
);
camera.position.set(160, 85, 160);

// Renderer
const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance"
});

renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

document.body.style.margin = "0";
document.body.style.overflow = "hidden";
document.body.appendChild(renderer.domElement);

// Camera navigation
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enableZoom = true;
controls.enablePan = true;
controls.zoomToCursor = true;
controls.zoomSpeed = 1.2;
controls.panSpeed = 1.0;
controls.minDistance = 0.5;
controls.maxDistance = 2000;
controls.maxPolarAngle = Math.PI / 2 - 0.01;
controls.target.set(0, 2, 0);
controls.update();



// Atmospheric sky
const sky = new Sky();
sky.scale.setScalar(4500);
scene.add(sky);

const skyUniforms = sky.material.uniforms;
skyUniforms.rayleigh.value = 2;
skyUniforms.mieCoefficient.value = 0.0075;
skyUniforms.mieDirectionalG.value = 0.8;

// Sun position
const sunDirection = new THREE.Vector3();

sunDirection.setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(45),
    THREE.MathUtils.degToRad(135)
);

skyUniforms.sunPosition.value.copy(sunDirection);

// Ambient lighting
const hemisphere = new THREE.HemisphereLight(
    0xe1efff, 0x64543b, 1.5
);
scene.add(hemisphere);

// Directional sunlight
const sun = new THREE.DirectionalLight(0xffefd3, 2.5);
sun.position.copy(sunDirection.clone().multiplyScalar(350));
sun.castShadow = true;

sun.shadow.mapSize.set(4096, 4096);
sun.shadow.camera.left = -200;
sun.shadow.camera.right = 200;
sun.shadow.camera.top = 200;
sun.shadow.camera.bottom = -200;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 800;
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.05;

scene.add(sun);
scene.add(sun.target);

// Construct terrain
const terrain = data.terrain;
const positions = [];
const indices = [];
const uvs = [];

const nx = terrain.x.length;
const nz = terrain.z.length;

for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
        positions.push(
            terrain.x[i],
            terrain.heights[j][i] ?? 0,
            terrain.z[j]
        );

        uvs.push(
            i / (nx - 1),
            1 - j / (nz - 1)
        );
    }
}

for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;

        const heights = [
            terrain.heights[j][i],
            terrain.heights[j][i + 1],
            terrain.heights[j + 1][i],
            terrain.heights[j + 1][i + 1]
        ];

        if (heights.every(Number.isFinite)) {
            indices.push(a, c, b, b, c, d);
        }
    }
}

const terrainGeometry = new THREE.BufferGeometry();

terrainGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
);

terrainGeometry.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute(uvs, 2)
);

terrainGeometry.setIndex(indices);
terrainGeometry.computeVertexNormals();

// Terrain material
const terrainMaterial = new THREE.MeshStandardMaterial({
    color: 0x7c8055,
    roughness: 1,
    metalness: 0
});

// Apply geographical satellite imagery
const texture = await new THREE.TextureLoader()
    .loadAsync("/satellite.png");

texture.colorSpace = THREE.SRGBColorSpace;
texture.anisotropy = renderer.capabilities.getMaxAnisotropy();

terrainMaterial.map = texture;
terrainMaterial.color.set(0xffffff);
terrainMaterial.needsUpdate = true;

// Add terrain to scene
const groundMesh = new THREE.Mesh(
    terrainGeometry,
    terrainMaterial
);

groundMesh.receiveShadow = true;
scene.add(groundMesh);

// Load corrected representative tree model
const gltf = await new GLTFLoader().loadAsync("https://pub-103138d8ecdf4688a27c36dc45445a48.r2.dev/tree_fixed.glb");
const model = gltf.scene;

model.updateMatrixWorld(true);

// Calculate original model dimensions
const bounds = new THREE.Box3().setFromObject(model);
const size = bounds.getSize(new THREE.Vector3());
const centre = bounds.getCenter(new THREE.Vector3());

if (![size.x, size.y, size.z].every(
    v => Number.isFinite(v) && v > 0
)) {
    throw new Error("Invalid tree model dimensions");
}

// Normalise model dimensions
const normalise = new THREE.Matrix4()
    .makeScale(1 / size.x, 1 / size.y, 1 / size.z)
    .multiply(
        new THREE.Matrix4().makeTranslation(
            -centre.x,
            -bounds.min.y,
            -centre.z
        )
    );

const dummy = new THREE.Object3D();
const treeMeshes = [];

// GPU-instanced forest rendering
model.traverse(mesh => {
    if (!mesh.isMesh) return;

    const instances = new THREE.InstancedMesh(
        mesh.geometry,
        mesh.material,
        data.trees.length
    );

    data.trees.forEach((tree, i) => {

        // DINO-derived geographical position
        dummy.position.set(
            tree.x,
            tree.y,
            tree.z
        );

        // Estimated crown diameter and tree height
        dummy.scale.set(
            tree.width,
            tree.height,
            tree.width
        );

        // Vary representative model orientation
        dummy.rotation.set(
            0,
            (i * 2.39996) % (Math.PI * 2),
            0
        );

        dummy.updateMatrix();

        const matrix = dummy.matrix.clone()
            .multiply(normalise)
            .multiply(mesh.matrixWorld);

        instances.setMatrixAt(i, matrix);
    });

    instances.instanceMatrix.needsUpdate = true;
    instances.castShadow = true;
    instances.receiveShadow = true;
    instances.computeBoundingSphere();

    scene.add(instances);
    treeMeshes.push(instances);
});

// Load individual tree attributes and AoH information
const detailsResponse = await fetch("/tree_details.json");

if (!detailsResponse.ok) {
    throw new Error("tree_details.json could not be loaded");
}

const details = await detailsResponse.json();

if (!Array.isArray(details) ||
    details.length !== data.trees.length) {
    throw new Error("Tree attributes do not match rendered trees");
}

// Initialise live satellite tracker
let tracker = null;
let selectedTree = null;

createTracker({
    camera,
    controls,
    data,
    details
})
.then(instance => {
    tracker = instance;
    tracker.selectTree(selectedTree);
})
.catch(error => {
    console.error("Satellite tracker failed:", error);
});

// Synchronise selected tree with satellite map
function setSelectedTree(tree) {
    selectedTree = tree;
    tracker?.selectTree(tree);
}

// Individual tree selection
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();

// Tree inspection panel
const panel = document.createElement("div");

panel.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    width: min(340px, 85vw);
    box-sizing: border-box;
    max-height: 75vh;
    overflow-y: auto;
    background: rgba(15, 27, 21, 0.95);
    color: #ffffff;
    padding: 20px;
    border-radius: 12px;
    font: 14px/1.65 Arial, sans-serif;
    white-space: pre-line;
    z-index: 1000;
    box-shadow: 0 8px 30px #0005;
    display: none;
`;

document.body.appendChild(panel);

let startX = null;
let startY = null;

// Distinguish clicking from camera dragging
renderer.domElement.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;

    startX = event.clientX;
    startY = event.clientY;
});

renderer.domElement.addEventListener("pointerup", event => {
    if (event.button !== 0 ||
        startX === null || startY === null) return;

    const movement = Math.hypot(
        event.clientX - startX,
        event.clientY - startY
    );

    startX = startY = null;

    if (movement > 5) return;

    const rect = renderer.domElement.getBoundingClientRect();

    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(mouse, camera);

    const hits = raycaster.intersectObjects(treeMeshes, false);

    // Close panel when empty space is clicked
    if (!hits.length) {
        panel.style.display = "none";
        setSelectedTree(null);
        return;
    }

    // Identify selected individual tree
    const tree = details[hits[0].instanceId];

    if (!tree) return;

    // Highlight selected tree on satellite map
    setSelectedTree(tree);

    // Prepare overlapping AoH species
    const speciesRecords = Array.isArray(tree.aoh_species)
        ? tree.aoh_species
        : [];

    const species = [...speciesRecords]
        .sort((a, b) => b.fraction - a.fraction)
        .map(s =>
            `${s.species}: ${(s.fraction * 100).toFixed(1)}%`
        )
        .join("\n");

    const ground = Number.isFinite(tree.ground_elevation_m)
        ? tree.ground_elevation_m.toFixed(2) + " m"
        : "Unknown";

    // Display tree measurements
    panel.textContent = `
ðŸŒ³ CANDIDATE TREE ${tree.id}

${tree.protected_area}

GEOGRAPHICAL LOCATION
Latitude: ${tree.latitude.toFixed(6)}
Longitude: ${tree.longitude.toFixed(6)}

STRUCTURAL CHARACTERISTICS
Estimated height: ${tree.height_m.toFixed(2)} m
Crown diameter: ${tree.crown_diameter_m.toFixed(2)} m
Crown area: ${tree.crown_area_m2.toFixed(2)} mÂ²
Estimated ground elevation: ${ground}

DETECTION INFORMATION
Source: ${tree.data_source}
Confidence: ${tree.detection_confidence}
Species identity: Unidentified

POTENTIAL SPECIES HABITAT
Surrounding ~1 km AoH grid cell

Mapped AoH species: ${tree.aoh_species_count ?? "Not assessed"}

${species || (
    tree.aoh_species_count === 0
    ? "No positive AoH overlap found"
    : "No overlapping AoH records loaded"
)}

Percentages represent estimated suitable habitat fractions within the AoH grid cell, not confirmed species presence.

Click empty space or press Escape to close.
    `.trim();

    panel.style.display = "block";
});

// Escape closes the inspection panel
window.addEventListener("keydown", event => {

    if (event.key === "Escape") {
        panel.style.display = "none";
        setSelectedTree(null);
    }
});
renderer.domElement.addEventListener("dblclick", event => {

    const rect = renderer.domElement.getBoundingClientRect();

    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(mouse, camera);

    const hits = raycaster.intersectObjects(treeMeshes, false);

    if (!hits.length) return;

    const tree = data.trees[hits[0].instanceId];

    if (!tree) return;

    const distance = Math.max(tree.width * 1.5, tree.height * 2, 8);

    controls.target.set(
        tree.x,
        tree.y + tree.height * 0.45,
        tree.z
    );

    camera.position.set(
        tree.x + distance,
        tree.y + tree.height * 0.65,
        tree.z + distance
    );

    controls.zoomToCursor = false;
    controls.minDistance = 0.1;
    controls.update();
});
// Animation loop
renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
});

// Responsive window resizing
window.addEventListener("resize", () => {

    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();

    renderer.setSize(
        window.innerWidth,
        window.innerHeight
    );
});

console.log(`${data.trees.length} candidate trees rendered`);
