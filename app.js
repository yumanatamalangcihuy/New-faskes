/* ======================================================================
   SEHATMAP — JAVASCRIPT APLIKASI
   Pelajari file ini dari atas ke bawah. Bagian interaksi diberi komentar.

   BAGIAN YANG PALING SERING DIUBAH:
   1) FIELD_ALIASES : sesuaikan nama kolom/properti dengan GeoJSON milik Anda.
   2) TYPE_COLORS   : ubah warna marker untuk kategori fasilitas.
   3) renderFacilityList() dan openDetail() : ubah kolom di daftar/panel atribut kanan.
   4) filterFeatures() : tambah aturan filter interaktif baru.
   ====================================================================== */

"use strict";

/* ----------------------------------------------------------------------
   A. PEMETAAN NAMA KOLOM GEOJSON
   GeoJSON Anda boleh memakai nama kolom berbeda. Alias di bawah membuat
   aplikasi mengenali contoh seperti Name, nama, Nama_Faskes, Alamat,
   Operasiona, Jam, Jenis, Kecamatan, dan variasinya.
   Tambahkan alias di sini jika nama atribut Anda berbeda.
   ---------------------------------------------------------------------- */
const FIELD_ALIASES = {
  name: ["name", "nama", "nama_faskes", "namafaskes", "namobj", "nama_objek", "facility", "facility_name", "faskes"],
  type: ["jenis_fasilitas", "jenis", "type", "jenis_faskes", "jenisfaskes", "kategori", "category", "tipe", "bentuk", "subkategori"],
  district: ["kecamatan", "kec", "district", "wilayah", "desa", "kelurahan", "kabupaten", "kota"],
  address: ["alamat", "address", "lokasi", "location", "alamat_lengkap"],
  status: ["operasional", "operasiona", "status", "kondisi", "status_operasional"],
  hours: ["jam", "jam_operasional", "jamoperasional", "operating_hours", "hours", "waktu_pelayanan"],
  rating: ["rating", "nilai", "skor", "score", "rating_faskes"]
};

/* ----------------------------------------------------------------------
   B. WARNA MARKER
   Ubah nilai warna berikut (kode HEX) untuk mengubah simbol di peta/daftar.
   Jika kategori tidak cocok dengan salah satu kata, warna DEFAULT dipakai.
   ---------------------------------------------------------------------- */
const TYPE_COLORS = {
  // Kata kunci yang lebih panjang ditulis lebih dulu agar "Klinik Gigi" tidak ikut warna "Klinik".
  "rumah sakit": "#e05260",
  "puskesmas pembantu": "#2fae7b",
  "puskesmas": "#0f9b8e",
  "klinik gigi": "#2eb4d8",
  "klinik": "#8b6bd6",
  "dokter praktik": "#f08a4b",
  "apotek": "#e7a33e",
  "posyandu": "#d95ca8",
  "laboratorium": "#3f83d5",
  "default": "#647b8e"
};

/* ----------------------------------------------------------------------
   C. SUMBER DATA (DATABASE)
   - persebarannn.geojson : titik fasilitas kesehatan (DATA UTAMA / default)
   - kotamalang.geojson   : poligon batas kecamatan (lapisan pendukung)
   Jika index.html dibuka langsung (file://), browser memblokir fetch().
   Maka data dibaca dari js/data-fallback.js (salinan kedua file di atas).
   ---------------------------------------------------------------------- */
/*
 * KONFIGURASI GEOSERVER — sesuaikan dengan workspace/layer yang kamu publish.
 * Contoh nama layer: "malang:persebarannn" dan "malang:kotamalang".
 */
const GEOSERVER_CONFIG = {
  enabled: true,
  baseUrl: "http://localhost:8080/geoserver",
  workspace: "GANTI_WORKSPACE",
  facilitiesLayer: "GANTI_WORKSPACE:persebarannn",
  boundaryLayer: "GANTI_WORKSPACE:kotamalang"
};

const DATA_URLS = {
  persebaran: "data/persebarannnb.geojson",
  batas: "data/kotamalang.geojson"
};

function buildWfsUrl(typeName) {
  const url = new URL(`${GEOSERVER_CONFIG.baseUrl.replace(/\/$/, "")}/ows`);
  url.search = new URLSearchParams({
    service: "WFS",
    version: "2.0.0",
    request: "GetFeature",
    typeNames: typeName,
    outputFormat: "application/json",
    srsName: "EPSG:4326"
  }).toString();
  return url.toString();
}

async function fetchGeoServerLayer(typeName) {
  const response = await fetch(buildWfsUrl(typeName), {
    headers: { Accept: "application/json" },
    cache: "no-store"
  });
  if (!response.ok) throw new Error(`GeoServer ${typeName}: HTTP ${response.status}`);
  return validateGeoJSON(await response.json());
}

// Kolom bawaan KML/QGIS yang tidak berguna bagi pembaca: disembunyikan dari panel atribut.
const HIDDEN_FIELDS = ["id", "description", "timestamp", "begin", "end", "altitudemode",
  "tessellate", "extrude", "visibility", "draworder", "icon"];

// Warna poligon batas kecamatan (kunci = nama kecamatan huruf kecil).
const DISTRICT_COLORS = {
  klojen: "#3f83d5", blimbing: "#0f9b8e", lowokwaru: "#8b6bd6",
  sukun: "#e7a33e", kedungkandang: "#e05260"
};

/* ----------------------------------------------------------------------
   D. STATUS APLIKASI + REFERENSI ELEMEN HTML
   Mengambil elemen berdasarkan id supaya bisa diubah oleh JavaScript.
   Kalau menambah tombol/input di HTML, biasanya Anda juga mengambilnya
   di bagian ini lalu menambahkan event handler pada bagian J.
   ---------------------------------------------------------------------- */
let allFeatures = [];
let filteredFeatures = [];
let currentSourceLabel = "persebarannn.geojson";
let activeGeoJsonLayer = null;
let selectedFeature = null;
let userLocationLayer = null;
let boundaryLayer = null;   // poligon kotamalang.geojson
let layerControl = null;
let pulseMarker = null;      // cincin berdenyut pada titik terpilih
let listItems = new Map();   // feature -> tombol daftar

const el = {
  dataSourceText: document.getElementById("dataSourceText"),
  searchInput: document.getElementById("searchInput"),
  clearSearchBtn: document.getElementById("clearSearchBtn"),
  typeFilter: document.getElementById("typeFilter"),
  districtFilter: document.getElementById("districtFilter"),
  resetBtn: document.getElementById("resetBtn"),
  facilityList: document.getElementById("facilityList"),
  resultCount: document.getElementById("resultCount"),
  listFooterText: document.getElementById("listFooterText"),
  statTotal: document.getElementById("statTotal"),
  statPoints: document.getElementById("statPoints"),
  statTypes: document.getElementById("statTypes"),
  statDistricts: document.getElementById("statDistricts"),
  mapLegend: document.getElementById("mapLegend"),
  fitBtn: document.getElementById("fitBtn"),
  locateBtn: document.getElementById("locateBtn"),
  messageBar: document.getElementById("messageBar"),
  workspace: document.querySelector(".workspace"),
  detailPanel: document.getElementById("detailPanel"),
  detailBody: document.getElementById("detailBody"),
  detailClose: document.getElementById("detailClose")
};

/* ----------------------------------------------------------------------
   E. MEMBUAT PETA LEAFLET
   setView([latitude, longitude], zoom). Koordinat awal diarahkan ke Malang.
   GeoJSON menyimpan koordinat sebagai [longitude, latitude], tetapi Leaflet
   setView memakai urutan [latitude, longitude].
   ---------------------------------------------------------------------- */
let map = null;
let baseLayers = {};

function initialiseMap() {
  if (typeof L === "undefined") {
    showMessage("Leaflet gagal dimuat. Periksa koneksi internet, lalu muat ulang halaman.", "error");
    return false;
  }

  // preferCanvas:false -> titik berupa SVG sehingga bisa dianimasikan lewat CSS.
  map = L.map("map", { zoomControl: true, preferCanvas: false }).setView([-7.9666, 112.6326], 12);

  // PANE KHUSUS batas kecamatan, z-index 350 < 400: berada DI BAWAH titik fasilitas.
  map.createPane("batas");
  map.getPane("batas").style.zIndex = 350;

  // KLIK PETA: cari titik fasilitas terdekat (toleransi 16 px) dan buka panel atributnya.
  // Cara ini membuat titik kecil tetap mudah diklik; klik area kosong menutup panel.
  map.on("click", (event) => {
    let nearest = null, best = 16;
    if (activeGeoJsonLayer) activeGeoJsonLayer.eachLayer((layer) => {
      if (!layer.getLatLng) return;
      const distance = map.latLngToContainerPoint(layer.getLatLng()).distanceTo(event.containerPoint);
      if (distance <= best) { best = distance; nearest = layer.feature; }
    });
    if (nearest) selectFeature(nearest, false); else closeDetail();
  });

  // PETA DASAR UTAMA: Esri World Street Map.
  // Penggunaan ini menghindari pesan 403 dari server tile OpenStreetMap yang
  // terlihat pada screenshot. Peta dasar tetap memerlukan koneksi internet.
  // Urutan URL tile Esri adalah {z}/{y}/{x}, bukan {z}/{x}/{y}.
  const esriStreet = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    {
      maxZoom: 19,
      attribution: 'Tiles &copy; Esri'
    }
  );

  // PETA DASAR ALTERNATIF: Esri World Topographic Map.
  // Pengguna bisa mengganti layer lewat kontrol di pojok kanan atas peta.
  const esriTopo = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
    {
      maxZoom: 19,
      attribution: 'Tiles &copy; Esri'
    }
  );

  // Pilih peta jalan sebagai default, lalu sediakan layer topografi sebagai pilihan.
  esriStreet.addTo(map);
  baseLayers = { "Peta jalan (Esri)": esriStreet, "Peta topografi (Esri)": esriTopo };
  layerControl = L.control.layers(baseLayers, null, { position: "topright", collapsed: true }).addTo(map);
  L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);

  // PERBAIKAN UKURAN PETA:
  // Leaflet menghitung banyaknya tile berdasarkan ukuran kontainer saat itu.
  // Jika layout belum selesai saat map dibuat, tile bisa hanya menutup sebagian
  // area. Fungsi ini menghitung ulang ukuran setiap kali wadah peta berubah.
  const mapElement = document.getElementById("map");
  const refreshMapSize = () => {
    if (!map || !map._loaded) return;
    requestAnimationFrame(() => {
      if (map && map._loaded) map.invalidateSize({ pan: false, animate: false });
    });
  };

  // ResizeObserver menangani perubahan ukuran kontainer, bukan hanya jendela.
  // Contoh: layout responsif, panel berubah ukuran, atau halaman baru selesai render.
  if (typeof ResizeObserver !== "undefined" && mapElement) {
    const mapResizeObserver = new ResizeObserver(refreshMapSize);
    mapResizeObserver.observe(mapElement);
  } else {
    window.addEventListener("resize", refreshMapSize, { passive: true });
  }

  // Beberapa pemanggilan setelah layout awal membantu pada browser/laptop lambat.
  map.whenReady(() => {
    refreshMapSize();
    setTimeout(refreshMapSize, 250);
    setTimeout(refreshMapSize, 800);
  });

  // Menangani lokasi perangkat jika pengguna menekan tombol "Lokasi saya".
  map.on("locationfound", (event) => {
    if (userLocationLayer) map.removeLayer(userLocationLayer);
    userLocationLayer = L.featureGroup([
      L.circleMarker(event.latlng, { radius: 8, color: "#ffffff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }),
      L.circle(event.latlng, { radius: event.accuracy, color: "#2563eb", weight: 1, fillColor: "#2563eb", fillOpacity: 0.08 })
    ]).addTo(map);
    map.flyTo(event.latlng, 16, { duration: 0.7 });
    showMessage("Lokasi perangkat ditemukan. Lingkaran menunjukkan perkiraan akurasi GPS/browser.");
  });
  map.on("locationerror", () => {
    showMessage("Lokasi tidak tersedia. Izinkan akses lokasi browser dan gunakan localhost atau HTTPS.", "error");
  });
  return true;
}

/* ----------------------------------------------------------------------
   F. FUNGSI PEMBACA PROPERTI
   Fungsi ini menormalkan spasi, huruf besar/kecil, dan tanda baca sehingga
   kolom "Nama Faskes" dapat dikenali sebagai "nama_faskes".
   ---------------------------------------------------------------------- */
function normalizeKey(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function valueToText(value) {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value).trim();
}

function readProperty(feature, aliases) {
  const properties = feature && feature.properties && typeof feature.properties === "object"
    ? feature.properties : {};
  const keys = Object.keys(properties);
  // Urutan alias = prioritas. Contoh: "kecamatan" dicari lebih dulu daripada "kelurahan".
  for (const alias of aliases.map(normalizeKey)) {
    const key = keys.find((k) => normalizeKey(k) === alias && valueToText(properties[k]) !== "");
    if (key) return { key, value: properties[key] };
  }
  return { key: "", value: "" };
}

function facilityName(feature) {
  const found = readProperty(feature, FIELD_ALIASES.name);
  return found.value ? valueToText(found.value) : `Fasilitas tanpa nama #${Math.max(0, allFeatures.indexOf(feature)) + 1}`;
}
function facilityType(feature) {
  const found = readProperty(feature, FIELD_ALIASES.type);
  return found.value ? valueToText(found.value) : "Jenis tidak diketahui";
}
function facilityDistrict(feature) {
  const found = readProperty(feature, FIELD_ALIASES.district);
  return found.value ? valueToText(found.value) : "Wilayah tidak diketahui";
}
function facilityAddress(feature) {
  const found = readProperty(feature, FIELD_ALIASES.address);
  return found.value ? valueToText(found.value) : "Alamat tidak tersedia";
}
function facilityMeta(feature) {
  // Metadata singkat pada daftar kiri. Kolom yang tidak ada pada GeoJSON dilewati.
  const parts = [];
  const type = facilityType(feature);
  const district = facilityDistrict(feature);
  const rating = readProperty(feature, FIELD_ALIASES.rating).value;
  const status = readProperty(feature, FIELD_ALIASES.status).value;
  if (type !== "Jenis tidak diketahui") parts.push(type);
  if (district !== "Wilayah tidak diketahui") parts.push(district);
  if (rating !== "") parts.push(`Rating ${valueToText(rating)}`);
  if (status !== "") parts.push(valueToText(status));
  const hours = valueToText(readProperty(feature, FIELD_ALIASES.hours).value);
  if (hours && hours !== "-") parts.push(hours);
  return parts.length ? parts.join(" · ") : "Klik untuk melihat atribut";
}

/* ----------------------------------------------------------------------
   G. WARNA KATEGORI + KEAMANAN TEKS
   escapeHTML mencegah nilai properti GeoJSON diperlakukan sebagai markup.
   Ini penting karena nama/alamat dari file yang diunggah adalah data luar.
   ---------------------------------------------------------------------- */
function colorForType(type) {
  const normalized = String(type || "").toLowerCase();
  const matchingType = Object.keys(TYPE_COLORS).find((key) => key !== "default" && normalized.includes(key));
  return TYPE_COLORS[matchingType || "default"];
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function readableLabel(key) {
  return String(key).replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
}

/* ----------------------------------------------------------------------
   H. PANEL ATRIBUT (SISI KANAN) + BATAS KECAMATAN
   Panel hanya terisi saat TITIK dari persebarannn.geojson diklik (peta atau
   daftar). Poligon kotamalang.geojson sengaja tidak membuka panel.
   Semua teks dipasang lewat textContent agar data luar aman.
   ---------------------------------------------------------------------- */
function makeNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function openDetail(feature) {
  const props = feature.properties || {};
  const nameKey = readProperty(feature, FIELD_ALIASES.name).key;
  const typeKey = readProperty(feature, FIELD_ALIASES.type).key;

  const head = makeNode("div", "detail-head");
  head.style.setProperty("--c", colorForType(facilityType(feature)));
  head.append(makeNode("span", "detail-type", facilityType(feature)),
              makeNode("h3", "detail-name", facilityName(feature)));

  const list = makeNode("div", "detail-list");
  let index = 0;
  const addRow = (label, value) => {
    const row = makeNode("div", "detail-row");
    row.style.setProperty("--i", index++);
    row.append(makeNode("span", "detail-key", label), makeNode("span", "detail-value", value));
    list.appendChild(row);
  };

  // Atribut dari GeoJSON (kolom teknis KML disembunyikan lewat HIDDEN_FIELDS).
  Object.entries(props).forEach(([key, value]) => {
    if (key === nameKey || key === typeKey || HIDDEN_FIELDS.includes(normalizeKey(key))) return;
    const text = valueToText(value);
    if (text !== "") addRow(readableLabel(key), text === "-" ? "—" : text);
  });

  const geometry = feature.geometry;
  if (geometry && geometry.type === "Point") {
    const [lng, lat] = geometry.coordinates;
    addRow("Koordinat (lat, lon)", `${lat.toFixed(6)}, ${lng.toFixed(6)}`);
    const link = makeNode("a", "detail-link", "Buka di Google Maps ↗");
    link.href = `https://www.google.com/maps?q=${lat},${lng}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.style.setProperty("--i", index);
    list.appendChild(link);
  }

  el.detailBody.replaceChildren(head, list);
  el.detailBody.scrollTop = 0;
  el.workspace.classList.add("has-detail");
  el.detailPanel.setAttribute("aria-hidden", "false");
}

function closeDetail() {
  if (!selectedFeature && !el.workspace.classList.contains("has-detail")) return;
  selectedFeature = null;
  el.workspace.classList.remove("has-detail");
  el.detailPanel.setAttribute("aria-hidden", "true");
  clearPulse();
  updateListSelection();
}

function clearPulse() {
  if (pulseMarker && map) map.removeLayer(pulseMarker);
  pulseMarker = null;
}

function showPulse(latlng) {
  clearPulse();
  pulseMarker = L.marker(latlng, {
    interactive: false, keyboard: false,
    icon: L.divIcon({ className: "pulse-icon", html: '<span class="pulse-ring"></span><span class="pulse-ring"></span>', iconSize: [46, 46], iconAnchor: [23, 23] })
  }).addTo(map);
}

function updateListSelection() {
  listItems.forEach((button, feature) => {
    const active = feature === selectedFeature;
    button.classList.toggle("selected", active);
    if (active) button.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
}

/* Batas kecamatan dari kotamalang.geojson (atribut WADMKC). */
function boundaryName(feature) {
  const found = readProperty(feature, ["wadmkc", "kecamatan", "nama", "name"]);
  return found.value ? valueToText(found.value) : "Wilayah";
}
function titleCase(text) { return text.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()); }

function styleBoundary(feature) {
  const name = boundaryName(feature);
  const color = DISTRICT_COLORS[normalizeKey(name)] || "#647b8e";
  const active = el.districtFilter.value !== "" && normalizeKey(el.districtFilter.value) === normalizeKey(name);
  return { className: "batas-area", color, weight: active ? 3 : 1.5, opacity: 0.85,
           dashArray: active ? null : "6 5", fillColor: color, fillOpacity: active ? 0.22 : 0.07 };
}

function setBoundary(data) {
  if (!map || !data) return;
  if (boundaryLayer) { map.removeLayer(boundaryLayer); layerControl.removeLayer(boundaryLayer); }
  boundaryLayer = L.geoJSON(validateGeoJSON(data), {
    pane: "batas",
    style: styleBoundary,
    onEachFeature: (feature, layer) => {
      layer.bindTooltip(() => {
        const name = boundaryName(feature);
        const total = filteredFeatures.filter((f) => normalizeKey(facilityDistrict(f)) === normalizeKey(name)).length;
        return `Kec. ${titleCase(name)} · ${total} fasilitas`;
      }, { sticky: true, className: "district-tip" });
      layer.on("mouseover", (e) => e.target.setStyle({ fillOpacity: 0.3, weight: 3 }));
      layer.on("mouseout", (e) => boundaryLayer.resetStyle(e.target));
    }
  }).addTo(map);
  layerControl.addOverlay(boundaryLayer, "Batas kecamatan (kotamalang)");
}

/* ----------------------------------------------------------------------
   I. FILTER, STATISTIK, DAFTAR DAN PETA
   Setiap perubahan search/dropdown menjalankan renderAll(), yang menghitung
   ulang kartu statistik, daftar lokasi, legenda, dan marker pada peta.
   Untuk menambah filter baru, tambahkan input di HTML lalu kondisinya di sini.
   ---------------------------------------------------------------------- */
function filterFeatures() {
  const query = normalizeKey(el.searchInput.value);
  const selectedType = el.typeFilter.value;
  const selectedDistrict = el.districtFilter.value;

  return allFeatures.filter((feature) => {
    const props = feature && feature.properties && typeof feature.properties === "object"
      ? feature.properties : {};
    const searchableText = normalizeKey([
      facilityName(feature), facilityType(feature), facilityDistrict(feature), facilityAddress(feature),
      ...Object.values(props).map(valueToText)
    ].join(" "));

    const matchesSearch = !query || searchableText.includes(query);
    const matchesType = !selectedType || facilityType(feature) === selectedType;
    const matchesDistrict = !selectedDistrict || facilityDistrict(feature) === selectedDistrict;
    return matchesSearch && matchesType && matchesDistrict;
  });
}

function updateSelectOptions(selectElement, values, defaultLabel, counts = {}) {
  const previousValue = selectElement.value;
  selectElement.replaceChildren();
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = defaultLabel;
  selectElement.appendChild(defaultOption);

  values.forEach((value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = counts[value] ? `${value} (${counts[value]})` : value;
    selectElement.appendChild(option);
  });

  // Pertahankan pilihan yang masih tersedia setelah file data diganti.
  if (values.includes(previousValue)) selectElement.value = previousValue;
}

function countBy(features, getter) {
  const counts = {};
  features.forEach((feature) => { const key = getter(feature); counts[key] = (counts[key] || 0) + 1; });
  return counts;
}

// Pilihan dropdown dibaca otomatis dari atribut Jenis_Fasilitas dan Kecamatan
// pada persebarannn.geojson, lengkap dengan jumlah fitur per pilihan.
function refreshFilterOptions() {
  const typeCounts = countBy(allFeatures, facilityType);
  const districtCounts = countBy(allFeatures, facilityDistrict);
  const sorted = (counts, unknown) => Object.keys(counts).filter((v) => v !== unknown).sort((a, b) => a.localeCompare(b, "id"));
  updateSelectOptions(el.typeFilter, sorted(typeCounts, "Jenis tidak diketahui"), "Semua jenis", typeCounts);
  updateSelectOptions(el.districtFilter, sorted(districtCounts, "Wilayah tidak diketahui"), "Semua wilayah", districtCounts);
}

// Angka statistik menghitung naik/turun secara halus.
function animateNumber(node, target) {
  const from = Number(node.dataset.value || 0);
  node.dataset.value = target;
  cancelAnimationFrame(node._raf);
  if (from === target || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    node.textContent = target.toLocaleString("id-ID");
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const p = Math.min((now - start) / 600, 1);
    node.textContent = Math.round(from + (target - from) * (1 - Math.pow(1 - p, 3))).toLocaleString("id-ID");
    if (p < 1) node._raf = requestAnimationFrame(step);
  };
  node._raf = requestAnimationFrame(step);
}

function updateStatistics(features) {
  const pointCount = features.filter((feature) => feature.geometry && feature.geometry.type === "Point").length;
  const typeCount = new Set(features.map(facilityType).filter((value) => value !== "Jenis tidak diketahui")).size;
  const districtCount = new Set(features.map(facilityDistrict).filter((value) => value !== "Wilayah tidak diketahui")).size;
  animateNumber(el.statTotal, features.length);
  animateNumber(el.statPoints, pointCount);
  animateNumber(el.statTypes, typeCount);
  animateNumber(el.statDistricts, districtCount);
  el.resultCount.textContent = features.length.toLocaleString("id-ID");
  el.listFooterText.textContent = `${features.length.toLocaleString("id-ID")} dari ${allFeatures.length.toLocaleString("id-ID")} fitur cocok`;
  el.clearSearchBtn.classList.toggle("visible", el.searchInput.value.length > 0);
}

/* DAFTAR LOKASI: mengubah markup di sini mengubah kolom yang tampil di panel kiri.
   Contoh menambah kolom status:
   1) Ambil nilai: const status = readProperty(feature, FIELD_ALIASES.status).value;
   2) Buat elemen <span> baru, lalu set textContent = valueToText(status).
   Gunakan textContent untuk data pengguna agar teks tidak dianggap sebagai HTML. */
function renderFacilityList(features) {
  el.facilityList.replaceChildren();
  listItems = new Map();
  if (features.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const icon = document.createElement("span");
    icon.textContent = "⌕";
    const message = document.createElement("p");
    message.textContent = allFeatures.length === 0
      ? "Belum ada data. Periksa folder data/."
      : "Tidak ada fasilitas yang cocok. Coba ubah pencarian atau reset filter.";
    empty.append(icon, message);
    el.facilityList.appendChild(empty);
    return;
  }

  features.forEach((feature, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "facility-item";
    if (feature === selectedFeature) button.classList.add("selected");
    button.style.setProperty("--i", Math.min(index, 14)); // jeda animasi masuk
    button.setAttribute("aria-label", `Tampilkan ${facilityName(feature)} pada peta`);

    const marker = document.createElement("span");
    marker.className = "facility-marker";
    marker.style.backgroundColor = colorForType(facilityType(feature));

    const text = document.createElement("span");
    text.className = "facility-text";

    const name = document.createElement("span");
    name.className = "facility-name";
    name.textContent = facilityName(feature);

    const meta = document.createElement("span");
    meta.className = "facility-meta";
    meta.textContent = facilityMeta(feature);

    const address = document.createElement("span");
    address.className = "facility-address";
    address.textContent = facilityAddress(feature);

    const arrow = document.createElement("span");
    arrow.className = "list-arrow";
    arrow.textContent = "›";
    arrow.setAttribute("aria-hidden", "true");

    text.append(name, meta, address);
    button.append(marker, text, arrow);
    button.addEventListener("click", () => selectFeature(feature, true));
    listItems.set(feature, button);
    el.facilityList.appendChild(button);
  });
}

function renderLegend(features) {
  el.mapLegend.replaceChildren();
  const types = [...new Set(features.map(facilityType))].sort((a, b) => a.localeCompare(b, "id"));
  if (types.length === 0) {
    const label = document.createElement("span");
    label.className = "legend-item";
    label.textContent = "Tidak ada kategori untuk ditampilkan";
    el.mapLegend.appendChild(label);
    return;
  }

  // Legenda panjang dibatasi menjadi 8 kategori supaya bagian bawah peta tetap rapi.
  types.slice(0, 8).forEach((type) => {
    const item = document.createElement("span");
    item.className = "legend-item";
    const swatch = document.createElement("span");
    swatch.className = "legend-swatch";
    swatch.style.backgroundColor = colorForType(type);
    const label = document.createElement("span");
    label.textContent = type;
    item.append(swatch, label);
    el.mapLegend.appendChild(item);
  });
  if (types.length > 8) {
    const extra = document.createElement("span");
    extra.className = "legend-item";
    extra.textContent = `+${types.length - 8} jenis`;
    el.mapLegend.appendChild(extra);
  }
}

function layerOf(feature) {
  let found = null;
  if (activeGeoJsonLayer) activeGeoJsonLayer.eachLayer((layer) => { if (layer.feature === feature) found = layer; });
  return found;
}

function renderMap(features) {
  if (!map) return;
  clearPulse();
  if (activeGeoJsonLayer) map.removeLayer(activeGeoJsonLayer);

  activeGeoJsonLayer = L.geoJSON({ type: "FeatureCollection", features }, {
    style: (feature) => {
      const color = colorForType(facilityType(feature));
      return { color, weight: 2, opacity: 0.9, fillColor: color, fillOpacity: 0.18 };
    },
    // className "marker-dot" dianimasikan di style.css (muncul membesar + hover).
    pointToLayer: (feature, latlng) => L.circleMarker(latlng, {
      radius: 8, color: "#ffffff", weight: 2, opacity: 1,
      fillColor: colorForType(facilityType(feature)), fillOpacity: 0.96,
      className: "marker-dot"
    }),
    onEachFeature: (feature, layer) => {
      layer.bindTooltip(facilityName(feature), { direction: "top", offset: [0, -8], className: "marker-tip" });
    }
  }).addTo(map);

  // Titik muncul bergantian (efek berurutan).
  let order = 0;
  activeGeoJsonLayer.eachLayer((layer) => {
    const node = layer.getElement && layer.getElement();
    if (node) node.style.animationDelay = `${Math.min(order++ * 14, 700)}ms`;
  });

  const current = selectedFeature && layerOf(selectedFeature);
  if (current && current.getLatLng) showPulse(current.getLatLng());
}

function renderAll() {
  filteredFeatures = filterFeatures();
  if (selectedFeature && !filteredFeatures.includes(selectedFeature)) closeDetail();
  updateStatistics(filteredFeatures);
  renderFacilityList(filteredFeatures);
  renderLegend(filteredFeatures);
  renderMap(filteredFeatures);
  if (boundaryLayer) boundaryLayer.setStyle(styleBoundary);
}

/* Dipanggil dari klik titik di peta (fly=false) atau klik item daftar (fly=true). */
function selectFeature(feature, fly = true) {
  const wasOpen = el.workspace.classList.contains("has-detail");
  selectedFeature = feature;
  openDetail(feature);
  updateListSelection();

  const layer = layerOf(feature);
  if (!layer || !map) return;
  if (feature.geometry && feature.geometry.type === "Point" && layer.getLatLng) {
    const latlng = layer.getLatLng();
    showPulse(latlng);
    // Tunggu animasi panel selesai (peta menyempit) lalu pusatkan titik.
    const move = () => {
      map.invalidateSize({ pan: false, animate: false });
      if (fly) map.flyTo(latlng, Math.max(map.getZoom(), 15), { duration: 0.65 });
      else map.panTo(latlng, { animate: true });
    };
    if (wasOpen) move(); else setTimeout(move, 520);
  } else if (layer.getBounds && layer.getBounds().isValid()) {
    map.fitBounds(layer.getBounds(), { padding: [35, 35], maxZoom: 16 });
  }
}

function fitVisibleFeatures() {
  if (!map || !activeGeoJsonLayer || filteredFeatures.length === 0) {
    showMessage("Tidak ada fitur untuk ditampilkan. Ubah filter pencarian.");
    return;
  }
  if (filteredFeatures.length === 1 && filteredFeatures[0].geometry?.type === "Point") {
    const feature = filteredFeatures[0];
    map.flyTo([feature.geometry.coordinates[1], feature.geometry.coordinates[0]], 15, { duration: 0.7 });
    return;
  }
  const bounds = activeGeoJsonLayer.getBounds();
  if (bounds.isValid()) map.fitBounds(bounds, { padding: [35, 35], maxZoom: 16 });
}

/* ----------------------------------------------------------------------
   J. MEMUAT DAN MEMVALIDASI GEOJSON
   File harus berupa FeatureCollection atau Feature. Standar GeoJSON memakai
   koordinat geografis WGS 84 / EPSG:4326 dan urutan [longitude, latitude].
   ---------------------------------------------------------------------- */
function validateGeoJSON(parsed) {
  if (parsed && parsed.type === "Feature") return { type: "FeatureCollection", features: [parsed] };
  if (!parsed || parsed.type !== "FeatureCollection" || !Array.isArray(parsed.features)) {
    throw new Error("Struktur file tidak dikenali. Gunakan GeoJSON bertipe Feature atau FeatureCollection.");
  }
  const invalidCount = parsed.features.filter((feature) => !feature || feature.type !== "Feature" || !feature.geometry).length;
  if (invalidCount > 0) {
    throw new Error(`${invalidCount} fitur tidak memiliki geometri yang valid. Periksa file GeoJSON Anda.`);
  }
  return parsed;
}

function setData(data, label) {
  const validated = validateGeoJSON(data);
  closeDetail();
  allFeatures = validated.features;
  selectedFeature = null;
  currentSourceLabel = label;
  el.dataSourceText.textContent = currentSourceLabel;
  refreshFilterOptions();
  renderAll();
  // Ukuran map dipastikan valid sebelum zoom ke seluruh data.
  requestAnimationFrame(() => {
    if (map && map._loaded) map.invalidateSize({ pan: false, animate: false });
    if (allFeatures.length) fitVisibleFeatures();
  });
  showMessage(`Berhasil memuat ${allFeatures.length.toLocaleString("id-ID")} fitur dari ${currentSourceLabel}.`);
}

async function loadDefaultData() {
  let persebaran = null, batas = null;

  // Prioritas utama: data titik dan batas kecamatan dari GeoServer WFS.
  if (GEOSERVER_CONFIG.enabled) {
    try {
      showMessage("Menghubungkan ke GeoServer…");
      const [facilities, boundaries] = await Promise.all([
        fetchGeoServerLayer(GEOSERVER_CONFIG.facilitiesLayer),
        fetchGeoServerLayer(GEOSERVER_CONFIG.boundaryLayer)
      ]);
      setBoundary(boundaries);
      setData(facilities, `GeoServer WFS · ${GEOSERVER_CONFIG.facilitiesLayer}`);
      return;
    } catch (error) {
      console.error("GeoServer WFS gagal dimuat:", error);
      showMessage(
        "GeoServer gagal diakses. Mencoba data lokal. Periksa URL, nama layer, WFS, dan CORS.",
        "error"
      );
    }
  }

  // Cadangan jika GeoServer belum terkonfigurasi atau tidak dapat diakses.
  let label = "persebarannn.geojson";
  try {
    const [r1, r2] = await Promise.all([
      fetch(DATA_URLS.persebaran, { cache: "no-store" }),
      fetch(DATA_URLS.batas, { cache: "no-store" })
    ]);
    if (!r1.ok || !r2.ok) throw new Error("File data lokal tidak dapat dibaca.");
    [persebaran, batas] = await Promise.all([r1.json(), r2.json()]);
  } catch (error) {
    const fallback = window.FALLBACK_DATA;
    if (!fallback) {
      el.dataSourceText.textContent = "Data gagal dimuat";
      showMessage(
        "Data gagal dimuat. Periksa konfigurasi GeoServer atau jalankan lewat Live Server.",
        "error"
      );
      renderAll();
      return;
    }
    persebaran = fallback.persebaran;
    batas = fallback.kotamalang;
    label = "persebarannn.geojson (salinan tertanam)";
  }
  setBoundary(batas);
  setData(persebaran, label);
}

/* Pesan status untuk memberi tahu pengguna tentang proses atau kesalahan. */
let messageTimer = null;
function showMessage(message, kind = "info") {
  if (!el.messageBar) return;
  el.messageBar.textContent = message;
  el.messageBar.classList.add("visible");
  el.messageBar.classList.toggle("error", kind === "error");
  if (messageTimer) clearTimeout(messageTimer);
  messageTimer = setTimeout(() => el.messageBar.classList.remove("visible"), kind === "error" ? 8000 : 5200);
}

/* ----------------------------------------------------------------------
   L. EVENTS / SEMUA KOLOM INTERAKTIF
   Daftar event di bawah menghubungkan input HTML dengan fungsi JavaScript.
   Jika menambahkan input interaktif baru ke index.html, tambahkan listener
   sejenis di sini agar kontrol tersebut benar-benar bekerja.
   ---------------------------------------------------------------------- */
function registerEvents() {
  // Kolom cari: refresh setiap kali isi teks berubah.
  el.searchInput.addEventListener("input", renderAll);

  // Tombol silang membersihkan pencarian teks.
  el.clearSearchBtn.addEventListener("click", () => {
    el.searchInput.value = "";
    renderAll();
    el.searchInput.focus();
  });

  // Dropdown jenis dan wilayah: filter daftar, statistik, legenda, dan peta.
  el.typeFilter.addEventListener("change", renderAll);
  el.districtFilter.addEventListener("change", renderAll);

  // Reset hanya menghapus pilihan filter, bukan menghapus file data.
  el.resetBtn.addEventListener("click", () => {
    el.searchInput.value = "";
    el.typeFilter.value = "";
    el.districtFilter.value = "";
    closeDetail();
    renderAll();
    fitVisibleFeatures();
  });

  // Panel atribut: tombol silang dan tombol Esc menutup panel.
  el.detailClose.addEventListener("click", closeDetail);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeDetail(); });

  // Tombol menyesuaikan tampilan peta dengan seluruh hasil filter.
  el.fitBtn.addEventListener("click", fitVisibleFeatures);

  // Tombol lokasi meminta izin lokasi dari browser/perangkat.
  el.locateBtn.addEventListener("click", () => {
    if (!map) return;
    if (!navigator.geolocation) {
      showMessage("Browser ini tidak mendukung layanan lokasi.", "error");
      return;
    }
    showMessage("Meminta izin lokasi dari browser…");
    map.locate({ enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  });
}

/* ----------------------------------------------------------------------
   M. MULAI APLIKASI
   1. Buat peta.
   2. Pasang event ke kontrol HTML.
   3. Muat data default, atau data demo jika fetch diblokir.
   ---------------------------------------------------------------------- */
const mapReady = initialiseMap();
registerEvents();
if (mapReady) {
  loadDefaultData();
} else {
  el.dataSourceText.textContent = "Peta gagal dimuat";
  el.facilityList.innerHTML = '<div class="empty-state"><span>!</span><p>Leaflet tidak tersedia. Periksa koneksi internet dan muat ulang halaman.</p></div>';
}
