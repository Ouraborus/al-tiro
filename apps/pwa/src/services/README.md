# Services

Client-side ports and adapters. Features call services; services never import features, the
app shell or UI. Every port has a real adapter and an in-memory one (AGENTS.md §2.4).

| Port | Real adapter | In-memory adapter |
|---|---|---|
| `ShopperApi` (`api/shopper-api.ts`) | `HttpShopperApi`: paths and schemas from `ENDPOINTS`, responses validated; mutations sent with `keepalive`; checkout updates over Server-Sent Events with a polling catch-up; receipt and its rotating signed QR token | `InMemoryShopperApi`: the domain `Cart`, packaged products, payments settled by hand, a receipt per paid visit with a QR token that changes every 15 s |
| `KeyValueStore` (`storage/`) | `LocalStorageStore` (namespaced, never throws) | `MemoryStore` |
| `Connectivity` | `BrowserConnectivity` (`online` / `offline`) | `ManualConnectivity` |
| `BarcodeScanner` (`scanner/`) | `CameraBarcodeScanner`: rear camera + `Detector` strategy (native `BarcodeDetector`, else self-hosted ZXing WebAssembly), torch, screen wake lock | `FakeBarcodeScanner` (`read(code)`) |
| `DemoBank` (`demo-bank.ts`) | `HttpDemoBank`: settles through the development route; the checkout screen offers it only when the store's `paymentMode` is `demo`, never from deployment state | `InMemoryDemoBank` |
| `CameraPermission` | `BrowserCameraPermission` (Permissions API + `getUserMedia`, camera released at once) | `FakeCameraPermission` (scripted answer) |
| `StaffApi` (`api/staff-api.ts`) | `HttpStaffApi`: staff bearer token, `verifyReceipt` and audit endpoints | `InMemoryStaffApi` (scripted) |
| `MerchantApi` (`api/merchant-api.ts`) | `HttpMerchantApi`: merchant stores, payment account, metrics and invoicing; HttpOnly cookie + CSRF header for browser mutations | `InMemoryMerchantApi` (scripted) |
| `QrScanner` (`scanner/`) | `CameraQrScanner`: rear camera + native `BarcodeDetector` (QR only) | scripted reads (`FakeQrScanner`) |
| `GoogleSignIn` (`google-sign-in.ts`) | `GoogleIdentitySignIn`: Google Identity Services, ID token | `FakeGoogleSignIn` (unavailable unless a client id is configured) |

Built on those ports:

- `ShopperSessionStore`: the current visit, the store QR it started from and its last known
  cart, validated on read, dropped when expired.
- `Preferences`: device flags between visits (e.g. the shopper has seen how Al Tiro works) and,
  only if the shopper ticks "Recordar en este teléfono", the mobile number for CoDi requests. It
  never leaves the phone except inside the payment request.
- `ScanQueue`: scans go to the API when possible and wait on the device otherwise; sent in order
  when the connection returns. Transient failures (no network, 5xx) keep the scan; definitive
  ones (unknown product, expired session) are reported once and dropped.

The WebAssembly reader (~400 KB gzip) is only downloaded on phones without a native barcode
detector, and the service worker keeps it after the first download (it is not precached).
