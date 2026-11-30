# Services

Client-side ports and adapters. Features call services; services never import features, the
app shell or UI. Every port has a real adapter and an in-memory one (AGENTS.md §2.4).

| Port | Real adapter | In-memory adapter |
|---|---|---|
| `ShopperApi` (`api/shopper-api.ts`) | `HttpShopperApi`: paths and schemas from `ENDPOINTS`, responses validated | `InMemoryShopperApi`: the domain `Cart`, packaged products |
| `KeyValueStore` (`storage/`) | `LocalStorageStore` (namespaced, never throws) | `MemoryStore` |
| `Connectivity` | `BrowserConnectivity` (`online` / `offline`) | `ManualConnectivity` |
| `BarcodeScanner` (`scanner/`) | `CameraBarcodeScanner`: rear camera + `Detector` strategy (native `BarcodeDetector`, else self-hosted ZXing WebAssembly), torch, screen wake lock | `FakeBarcodeScanner` (`read(code)`) |
| `CameraPermission` | `BrowserCameraPermission` (Permissions API + `getUserMedia`, camera released at once) | `FakeCameraPermission` (scripted answer) |

Built on those ports:

- `ShopperSessionStore`: the current visit, the store QR it started from and its last known
  cart, validated on read, dropped when expired.
- `Preferences`: device flags between visits (e.g. the shopper has seen how Al Tiro works).
- `ScanQueue`: scans go to the API when possible and wait on the device otherwise; sent in order
  when the connection returns. Transient failures (no network, 5xx) keep the scan; definitive
  ones (unknown product, expired session) are reported once and dropped.

The WebAssembly reader (~400 KB gzip) is only downloaded on phones without a native barcode
detector, and the service worker keeps it after the first download (it is not precached).
