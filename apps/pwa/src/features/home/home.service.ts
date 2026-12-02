import type { DemoStoreDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';

/** The landing page's use of the app services. No DOM. */
export class HomeService {
  constructor(private readonly services: AppServices) {}

  /**
   * The demonstration stores the deployment offers. When the directory cannot be read the page
   * still works: it keeps telling the shopper to scan the store's QR.
   */
  async demoStores(): Promise<readonly DemoStoreDto[]> {
    const result = await this.services.api.listDemoStores();
    return result.ok ? result.value.stores : [];
  }
}
