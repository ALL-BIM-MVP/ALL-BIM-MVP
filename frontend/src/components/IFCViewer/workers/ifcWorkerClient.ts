export class IfcWorkerClient {
  private worker: Worker;
  private reqCounter = 0;

  constructor() {
    this.worker = new Worker(new URL('./ifcWorker.ts', import.meta.url), { type: 'module' });
  }

  private nextReqId() { return `r${++this.reqCounter}`; }

  openModel(
    buffer: ArrayBuffer,
    callbacks: {
      onProgress?: (percent: number, label: string) => void;
      onShellReady: (data: { shellMeshes: any[]; typeGroups: any[]; levelGroups: any[]; expressIdToTypeEntries: [number, string][] }) => void;
      onDetailMesh?: (mesh: any) => void;
      onDetailDone?: () => void;
    }
  ) {
    const reqId = this.nextReqId();
    const handler = (e: MessageEvent) => {
      const msg = e.data;
      if (msg.reqId !== reqId) return;
      if (msg.type === 'progress') callbacks.onProgress?.(msg.percent, msg.label);
      else if (msg.type === 'shellReady') callbacks.onShellReady(msg);
      else if (msg.type === 'detailMesh') callbacks.onDetailMesh?.(msg.mesh);
      else if (msg.type === 'detailDone') {
        callbacks.onDetailDone?.();
        this.worker.removeEventListener('message', handler);
      }
      else if (msg.type === 'fatalError') {
        console.error('[ifcWorker]', msg.error);
        this.worker.removeEventListener('message', handler);
      }
    };
    this.worker.addEventListener('message', handler);
    this.worker.postMessage({ cmd: 'openModel', reqId, buffer }, [buffer]);
  }

  openModels(
    buffers: ArrayBuffer[],
    callbacks: {
      onProgress?: (percent: number, label: string) => void;
      onShellReady: (data: { shellMeshes: any[]; typeGroups: any[]; levelGroups: any[]; expressIdToTypeEntries: [number, string][] }) => void;
      onDetailMesh?: (mesh: any) => void;
      onDetailDone?: () => void;
    },
    options: { coordinateToOrigin?: boolean; sourceFileIds?: string[] } = {},
  ): Promise<void> {
    const reqId = this.nextReqId();
    return new Promise((resolve, reject) => {
      let completedModels = 0;
      const handler = (e: MessageEvent) => {
        const msg = e.data;
        if (msg.reqId !== reqId) return;
        if (msg.type === 'progress') callbacks.onProgress?.(msg.percent, msg.label);
        else if (msg.type === 'shellReady') callbacks.onShellReady(msg);
        else if (msg.type === 'detailMesh') callbacks.onDetailMesh?.(msg.mesh);
        else if (msg.type === 'detailDone') {
          completedModels += 1;
          if (completedModels >= buffers.length) {
            callbacks.onDetailDone?.();
            this.worker.removeEventListener('message', handler);
            resolve();
          }
        } else if (msg.type === 'fatalError') {
          this.worker.removeEventListener('message', handler);
          reject(new Error(msg.error ?? 'No se pudo cargar el modelo IFC federado.'));
        }
      };
      this.worker.addEventListener('message', handler);
      this.worker.postMessage({
        cmd: 'openModels',
        reqId,
        buffers,
        coordinateToOrigin: options.coordinateToOrigin ?? true,
        sourceFileIds: options.sourceFileIds ?? [],
      }, buffers);
    });
  }

  getEntityDetails(expressId: number): Promise<any> {
    const reqId = this.nextReqId();
    return new Promise((resolve, reject) => {
      const handler = (e: MessageEvent) => {
        const msg = e.data;
        if (msg.reqId !== reqId) return;
        this.worker.removeEventListener('message', handler);
        if (msg.type === 'entityDetails') resolve(msg.result);
        else reject(new Error(msg.error ?? 'error desconocido'));
      };
      this.worker.addEventListener('message', handler);
      this.worker.postMessage({ cmd: 'getEntityDetails', reqId, expressId });
    });
  }

  indexAllParams(): Promise<any[]> {
    const reqId = this.nextReqId();
    return new Promise((resolve) => {
      const handler = (e: MessageEvent) => {
        const msg = e.data;
        if (msg.reqId !== reqId) return;
        this.worker.removeEventListener('message', handler);
        resolve(msg.paramIndex);
      };
      this.worker.addEventListener('message', handler);
      this.worker.postMessage({ cmd: 'indexAllParams', reqId });
    });
  }

  buildGuidMap(): Promise<Map<string, number>> {
    const reqId = this.nextReqId();
    return new Promise((resolve) => {
      const handler = (e: MessageEvent) => {
        const msg = e.data;
        if (msg.reqId !== reqId) return;
        this.worker.removeEventListener('message', handler);
        resolve(msg.map);
      };
      this.worker.addEventListener('message', handler);
      this.worker.postMessage({ cmd: 'buildGuidMap', reqId });
    });
  }

  checkLineExists(expressId: number): Promise<boolean> {
    const reqId = this.nextReqId();
    return new Promise((resolve) => {
      const handler = (e: MessageEvent) => {
        const msg = e.data;
        if (msg.reqId !== reqId) return;
        this.worker.removeEventListener('message', handler);
        resolve(msg.exists);
      };
      this.worker.addEventListener('message', handler);
      this.worker.postMessage({ cmd: 'checkLineExists', reqId, expressId });
    });
  }

  resolveElementIds(
    expressIds: number[],
    globalIds?: (string | null)[],
    sourceFileIds?: (string | null)[],
  ): Promise<number[]> {
    const reqId = this.nextReqId();
    return new Promise((resolve) => {
      const handler = (e: MessageEvent) => {
        const msg = e.data;
        if (msg.reqId !== reqId) return;
        this.worker.removeEventListener('message', handler);
        resolve(msg.renderIds ?? []);
      };
      this.worker.addEventListener('message', handler);
      this.worker.postMessage({ cmd: 'resolveElementIds', reqId, expressIds, globalIds, sourceFileIds });
    });
  }

  dispose() { this.worker.terminate(); }
}
