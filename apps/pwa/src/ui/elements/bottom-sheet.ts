/**
 * `<at-bottom-sheet><dialog aria-labelledby="…">…</dialog></at-bottom-sheet>`
 *
 * A modal sheet anchored to the bottom (thumb zone). Uses the native <dialog> top layer:
 * focus trap, Esc and inert background for free. Light dismiss uses `closedby="any"` with a
 * click-outside fallback where unsupported (modern-web-guidance "light-dismiss-a-dialog").
 *
 * The <dialog> is resolved lazily: when the parser streams the document, children may not
 * exist yet in connectedCallback.
 */
export class AtBottomSheet extends HTMLElement {
  private prepared: HTMLDialogElement | null = null;

  connectedCallback(): void {
    // Prepare now if the dialog is already there; otherwise on first use.
    if (this.querySelector('dialog')) this.dialog();
  }

  disconnectedCallback(): void {
    this.prepared?.removeEventListener('click', this.onBackdropClick);
    this.prepared = null;
  }

  get open(): boolean {
    return this.querySelector('dialog')?.open ?? false;
  }

  show(): void {
    const dialog = this.dialog();
    if (!dialog.open) dialog.showModal();
  }

  close(returnValue?: string): void {
    this.querySelector('dialog')?.close(returnValue);
  }

  private dialog(): HTMLDialogElement {
    const dialog = this.querySelector('dialog');
    if (!dialog) throw new Error('<at-bottom-sheet> needs a <dialog> child');
    if (this.prepared !== dialog) {
      dialog.setAttribute('closedby', 'any');
      if (!('closedBy' in HTMLDialogElement.prototype)) {
        dialog.addEventListener('click', this.onBackdropClick);
      }
      this.prepared = dialog;
    }
    return dialog;
  }

  private readonly onBackdropClick = (event: MouseEvent): void => {
    const dialog = this.prepared;
    if (!dialog || event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside =
      rect.top <= event.clientY &&
      event.clientY <= rect.top + rect.height &&
      rect.left <= event.clientX &&
      event.clientX <= rect.left + rect.width;
    if (!inside) dialog.close();
  };
}
