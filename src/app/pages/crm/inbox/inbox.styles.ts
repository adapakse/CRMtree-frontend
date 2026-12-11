// Styles shared by the Inbox screen and its dialogs.
export const INBOX_SHARED_STYLES = `
  .ib-muted { color: var(--gray-500); font-size: 12px; }
  .ib-note { border-radius: 10px; padding: 10px 14px; font-size: 14px; display: flex; gap: 10px; align-items: flex-start;
             background: color-mix(in srgb, #FEFCE8 var(--tint-mix), var(--surface));
             border: 1px solid color-mix(in srgb, #FDE68A var(--tint-mix), var(--surface));
             color: oklch(from #854D0E max(l, var(--text-min-l)) c h); }
  .ib-overlay { position: fixed; inset: 0; z-index: 200; background: rgba(0, 0, 0, .35); display: flex; justify-content: flex-end; }
  .ib-overlay.is-centered { justify-content: center; align-items: center; padding: 16px; }
  .ib-panel { width: 440px; max-width: 100vw; height: 100%; background: var(--surface); display: flex; flex-direction: column;
              box-shadow: var(--shadow-lg); }
  .ib-dialog { width: 480px; max-width: 100%; max-height: calc(100dvh - 32px); background: var(--surface); border-radius: 14px;
               border: 1px solid var(--gray-200); display: flex; flex-direction: column; box-shadow: var(--shadow-lg); }
  .ib-panel-hdr { display: flex; align-items: center; gap: 12px; padding: 16px 20px; border-bottom: 1px solid var(--gray-200); }
  .ib-panel-hdr h2 { flex: 1; margin: 0; font-size: 16px; font-weight: 600; color: var(--gray-900); }
  .ib-close { border: 0; background: none; cursor: pointer; color: var(--gray-500); font-size: 16px; padding: 4px; line-height: 1; }
  .ib-panel-body { flex: 1; overflow-y: auto; padding: 16px 20px; display: grid; gap: 12px; align-content: start; }
  .ib-panel-ftr { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; justify-content: flex-end; padding: 12px 20px;
                  border-top: 1px solid var(--gray-200); }
  b { font-weight: 600; }
  @media (max-width: 767px) {
    .ib-panel { width: 100vw; }
    .ib-panel-ftr .btn { flex: 1 1 100%; justify-content: center; }
  }
`;
