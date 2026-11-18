import { useEffect, useState, useSyncExternalStore, type ReactNode, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Info, MessageSquare } from 'lucide-react';

type DialogRequest =
  | { kind: 'alert'; message: string; resolve: () => void }
  | { kind: 'confirm'; message: string; resolve: (confirmed: boolean) => void }
  | { kind: 'prompt'; message: string; defaultValue: string; resolve: (value: string | null) => void };

let activeDialogRequest: DialogRequest | null = null;
const queuedDialogRequests: DialogRequest[] = [];
const dialogSubscribers = new Set<() => void>();
let returnFocusElement: HTMLElement | null = null;

const notifyDialogSubscribers = () => {
  dialogSubscribers.forEach((subscriber) => subscriber());
};

const enqueueDialog = (request: DialogRequest) => {
  if (activeDialogRequest) {
    queuedDialogRequests.push(request);
    return;
  }
  const activeElement = typeof document !== 'undefined' ? document.activeElement : null;
  returnFocusElement =
    typeof HTMLElement !== 'undefined' && activeElement instanceof HTMLElement ? activeElement : null;
  activeDialogRequest = request;
  notifyDialogSubscribers();
};

const settleActiveDialog = (confirmed: boolean, value = '') => {
  const request = activeDialogRequest;
  if (!request) return;

  if (request.kind === 'alert') request.resolve();
  else if (request.kind === 'confirm') request.resolve(confirmed);
  else request.resolve(confirmed ? value : null);

  activeDialogRequest = queuedDialogRequests.shift() ?? null;
  if (!activeDialogRequest) {
    const elementToFocus = returnFocusElement;
    returnFocusElement = null;
    if (elementToFocus?.isConnected) {
      requestAnimationFrame(() => elementToFocus.focus());
    }
  }
  notifyDialogSubscribers();
};

const subscribeToDialogs = (subscriber: () => void) => {
  dialogSubscribers.add(subscriber);
  return () => {
    dialogSubscribers.delete(subscriber);
  };
};

const getActiveDialog = () => activeDialogRequest;

export const appAlert = (message: string): void => {
  enqueueDialog({ kind: 'alert', message, resolve: () => undefined });
};

export const appConfirm = (message: string): Promise<boolean> =>
  new Promise((resolve) => enqueueDialog({ kind: 'confirm', message, resolve }));

export const appPrompt = (message: string, defaultValue = ''): Promise<string | null> =>
  new Promise((resolve) => enqueueDialog({ kind: 'prompt', message, defaultValue, resolve }));

export const AppDialogProvider = ({ children }: { children: ReactNode }) => {
  const activeDialog = useSyncExternalStore(subscribeToDialogs, getActiveDialog, getActiveDialog);
  const [promptValue, setPromptValue] = useState('');
  const settle = (confirmed: boolean, value = promptValue) => settleActiveDialog(confirmed, value);

  useEffect(() => {
    setPromptValue(activeDialog?.kind === 'prompt' ? activeDialog.defaultValue : '');
  }, [activeDialog]);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Tab') {
      const focusableElements = event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      const firstElement = focusableElements.item(0);
      const lastElement = focusableElements.item(focusableElements.length - 1);
      if (!firstElement || !lastElement) {
        event.preventDefault();
        return;
      }

      const focusIsInsideDialog = event.currentTarget.contains(document.activeElement);
      if (event.shiftKey && (!focusIsInsideDialog || document.activeElement === firstElement)) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && (!focusIsInsideDialog || document.activeElement === lastElement)) {
        event.preventDefault();
        firstElement.focus();
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      settle(false);
    } else if (
      event.key === 'Enter'
      && activeDialog?.kind === 'prompt'
      && event.target instanceof HTMLInputElement
    ) {
      event.preventDefault();
      settle(true, promptValue);
    }
  };

  const dialogTitle = activeDialog?.kind === 'alert'
    ? 'Aviso'
    : activeDialog?.kind === 'prompt'
      ? 'Indique un motivo'
      : 'Confirmar acción';

  return (
    <>
      {children}
      {activeDialog && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[20000] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <section
            role={activeDialog.kind === 'alert' ? 'alertdialog' : 'dialog'}
            aria-modal="true"
            aria-labelledby="app-dialog-title"
            aria-describedby="app-dialog-message"
            onKeyDown={handleKeyDown}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-2xl"
          >
            <div className="flex items-start gap-3 p-6">
              <div className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl ${
                activeDialog.kind === 'confirm'
                  ? 'bg-amber-50 text-amber-600'
                  : 'bg-blue-50 text-[#0056b3]'
              }`}>
                {activeDialog.kind === 'confirm'
                  ? <AlertTriangle size={22} />
                  : activeDialog.kind === 'prompt'
                    ? <MessageSquare size={22} />
                    : <Info size={22} />}
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="app-dialog-title" className="text-base font-bold text-gray-800">
                  {dialogTitle}
                </h2>
                <p id="app-dialog-message" className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-gray-600">
                  {activeDialog.message}
                </p>
                {activeDialog.kind === 'prompt' && (
                  <input
                    autoFocus
                    aria-label="Motivo"
                    type="text"
                    value={promptValue}
                    onChange={(event) => setPromptValue(event.target.value)}
                    className="mt-4 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-gray-800 outline-none transition focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20"
                  />
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-gray-100 bg-gray-50/70 px-6 py-4">
              {activeDialog.kind !== 'alert' && (
                <button
                  type="button"
                  onClick={() => settle(false)}
                  className="rounded-xl px-4 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-100"
                >
                  Cancelar
                </button>
              )}
              <button
                type="button"
                autoFocus={activeDialog.kind !== 'prompt'}
                onClick={() => settle(true)}
                className="rounded-xl bg-[#0056b3] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#004494]"
              >
                {activeDialog.kind === 'alert' ? 'Entendido' : activeDialog.kind === 'prompt' ? 'Continuar' : 'Confirmar'}
              </button>
            </div>
          </section>
        </div>,
        document.body
      )}
    </>
  );
};
