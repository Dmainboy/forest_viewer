import "cesium/Build/Cesium/Widgets/widgets.css";
import proj4 from "proj4";

export async function createTracker({ camera, controls, data, details }) {

    window.CESIUM_BASE_URL = "/cesium/";
    const Cesium = await import("cesium");

    Cesium.Ion.defaultAccessToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6Ii1YM2lxREdidk1mN21OTFQiLCJqdGkiOiI5N2RhYzVmNy1mY2Q5LTQ1OTEtOGMzNy0yODEyNDQ4MjM3OWIiLCJpZCI6NTc1MTQzLCJpc3MiOiJodHRwczovL2FwaS5jZXNpdW0uY29tIiwiYXVkIjoidW5kZWZpbmVkX2RlZmF1bHQiLCJpYXQiOjE3OTgyMzI0ODV9.XsLaU8kj_7MZQ5Fl40sPxCT9VkjLis3PyY6htrVWM9Q";

    const config = await fetch("/tracker_config.json").then(r => r.json());

    // Coordinate transformation
    proj4.defs("EPSG:32738",
        "+proj=utm +zone=38 +south +datum=WGS84 +units=m +no_defs"
    );

    function toGeo(x, z) {
        return proj4(config.crs, "EPSG:4326", [
            config.origin_x + x,
            config.origin_y - z
        ]);
    }

    function toCartesian(x, z) {
        const [lon, lat] = toGeo(x, z);
        return Cesium.Cartesian3.fromDegrees(lon, lat);
    }

    // Satellite tracker container
    const container = document.createElement("div");

    container.style.cssText = `
        position: fixed;
        bottom: 20px;
        left: 20px;
        width: 340px;
        height: 280px;
        border: 2px solid #ffffff;
        border-radius: 12px;
        overflow: hidden;
        z-index: 900;
        box-shadow: 0 4px 20px #0008;
    `;

    document.body.appendChild(container);

    // Initialise satellite map
    const map = new Cesium.Viewer(container, {
        sceneMode: Cesium.SceneMode.SCENE2D,
        baseLayer: Cesium.ImageryLayer.fromWorldImagery(),
        baseLayerPicker: false,
        animation: false,
        timeline: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        fullscreenButton: false,
        infoBox: false,
        selectionIndicator: false,
        requestRenderMode: true
    });

    // Display protected area boundary
    await map.dataSources.add(
        Cesium.GeoJsonDataSource.load("/protected_area.geojson", {
            stroke: Cesium.Color.YELLOW,
            fill: Cesium.Color.TRANSPARENT,
            strokeWidth: 2
        })
    );

    // Display segmented crowns, if exported
    if (config.has_crowns) {
        await map.dataSources.add(
            Cesium.GeoJsonDataSource.load("/crowns.geojson", {
                stroke: Cesium.Color.LIME,
                fill: Cesium.Color.LIME.withAlpha(0.1),
                strokeWidth: 1
            })
        );
    }

    // Detected treetops
    details.forEach(tree => {
        map.entities.add({
            position: Cesium.Cartesian3.fromDegrees(
                tree.longitude, tree.latitude
            ),
            point: {
                pixelSize: 5,
                color: Cesium.Color.LIME,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 1
            }
        });
    });

    // Camera position marker
    const cameraDot = map.entities.add({
        point: {
            pixelSize: 13,
            color: Cesium.Color.DODGERBLUE,
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 2
        }
    });

    // Selected tree marker
    const selectedDot = map.entities.add({
        show: false,
        point: {
            pixelSize: 15,
            color: Cesium.Color.YELLOW,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 2
        }
    });

    // Camera viewing direction
    const arrow = map.entities.add({
        polyline: {
            positions: [],
            width: 7,
            material: new Cesium.PolylineArrowMaterialProperty(
                Cesium.Color.CYAN
            )
        }
    });

    // Map extent around forest and camera
    function fitMap() {
        const xmin = Math.min(...data.terrain.x, camera.position.x) - 50;
        const xmax = Math.max(...data.terrain.x, camera.position.x) + 50;
        const zmin = Math.min(...data.terrain.z, camera.position.z) - 50;
        const zmax = Math.max(...data.terrain.z, camera.position.z) + 50;

        const corners = [
            toGeo(xmin, zmin),
            toGeo(xmin, zmax),
            toGeo(xmax, zmin),
            toGeo(xmax, zmax)
        ];

        const lon = corners.map(p => p[0]);
        const lat = corners.map(p => p[1]);

        map.camera.setView({
            destination: Cesium.Rectangle.fromDegrees(
                Math.min(...lon), Math.min(...lat),
                Math.max(...lon), Math.max(...lat)
            )
        });
    }

    // Synchronise map with Three.js navigation
    function updateTracker() {
        cameraDot.position = toCartesian(
            camera.position.x, camera.position.z
        );

        arrow.polyline.positions = [
            toCartesian(camera.position.x, camera.position.z),
            toCartesian(controls.target.x, controls.target.z)
        ];

        const [lon, lat] = toGeo(camera.position.x, camera.position.z);

        const visible = map.camera.computeViewRectangle();

        if (!visible || !Cesium.Rectangle.contains(
            visible, Cesium.Cartographic.fromDegrees(lon, lat)
        )) {
            fitMap();
        }

        map.scene.requestRender();
    }

    // Highlight selected individual tree
    function selectTree(tree) {
        selectedDot.show = Boolean(tree);

        if (tree) {
            selectedDot.position = Cesium.Cartesian3.fromDegrees(
                tree.longitude, tree.latitude
            );
        }

        map.scene.requestRender();
    }

    // Map legend
    const legend = document.createElement("div");

    legend.style.cssText = `
        position: absolute;
        top: 8px;
        left: 8px;
        padding: 6px 10px;
        background: #142019cc;
        color: white;
        border-radius: 5px;
        font: 11px/1.6 Arial;
        pointer-events: none;
    `;

    legend.textContent = "🔵 Camera   🟡 Selected tree   🟢 Treetops";

    container.appendChild(legend);

    fitMap();
    updateTracker();
    controls.addEventListener("change", updateTracker);

    return { selectTree };
}