# Services

Client-side ports and adapters. Features call services; services never import features, the
app shell or UI. Every port has a real adapter and an in-memory one (AGENTS.md §2.4).

| Port | Real adapter | In-memory adapter |
|---|---|---|
| `ShopperApi` (`api/shopper-api.ts`) | `HttpShopperApi`: paths and schemas from `ENDPOINTS`, responses validated | `InMemoryShopperApi`: the domain `Cart`, packaged products |
| `KeyValueStore` (`storage/`) | `LocalStorageStore` (namespaced, never throws) | `MemoryStore` |
| `Connectivity` | `BrowserConnectivity` (`online` / `offline`) | `ManualConnectivity` |

Built on those ports:

- `ShopperSessionStore`: the current visit and its last known cart, validated on read, dropped
  when expired.
- `ScanQueue`: scans go to the API when possible and wait on the device otherwise; sent in order
  when the connection returns. Transient failures (no network, 5xx) keep the scan; definitive
  ones (unknown product, expired session) are reported once and dropped.

The barcode scanner port arrives with the scanner screen (#15).
