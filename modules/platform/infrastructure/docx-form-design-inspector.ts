import { inspectDocxTemplate } from '@app/documents/docx-template-inspector';
import type { FormDesignInspector } from '../application/index.ts';

export const createDocxFormDesignInspector = (): FormDesignInspector => ({
  inspect: (bytes) => Promise.resolve(inspectDocxTemplate(bytes)),
});
