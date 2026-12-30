export type AssistantMode = 'standard' | 'architecture' | 'research' | 'image';

export type AspectRatio = '1:1' | '16:9' | '4:3' | '3:4' | '9:16';

export const ASPECT_RATIO_OPTIONS: AspectRatio[] = ['1:1', '16:9', '4:3', '3:4', '9:16'];

export const ASPECT_RATIO_DIMENSIONS: Record<AspectRatio, { width: number; height: number }> = {
  '1:1': { width: 1024, height: 1024 },
  '16:9': { width: 1280, height: 720 },
  '4:3': { width: 1024, height: 768 },
  '3:4': { width: 768, height: 1024 },
  '9:16': { width: 720, height: 1280 },
};

export interface ResearchSource {
  url: string;
  title?: string;
}

export interface VisualEssence {
  palette: string[];
  mood: string;
  typography: string;
  sections: string[];
  summary: string;
}

export interface GeneratedImageMeta {
  assetId: string;
  prompt: string;
  aspectRatio: AspectRatio;
  width?: number;
  height?: number;
}

export interface PendingAttachment {
  id: string;
  name: string;
  mimeType: string;
  kind: 'image' | 'file';
  size: number;
  /** Data URL for images (cropped/resized) or UTF-8 text content for code/text files */
  dataUrl?: string;
  textContent?: string;
  assetId?: string;
}

export interface ChatMessage {
  id: string;
  ownerId?: string;
  chatId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: AssistantMode;
  sources?: ResearchSource[];
  visualEssence?: VisualEssence;
  imageMeta?: GeneratedImageMeta;
  attachmentNames?: string[];
  /** Client-only transient data URL for displaying user-attached images in current session */
  localAttachments?: PendingAttachment[];
  /** Client-only flag while assistant message is streaming */
  isStreaming?: boolean;
  /** Client-only loading phrase ("Thinking…", "Searching…", "Creating image…") */
  statusLabel?: string;
  createdAtMs: number;
}

export interface ArtifactFile {
  id: string;
  ownerId?: string;
  chatId: string;
  name: string;
  language: string;
  content: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ChatProject {
  id: string;
  ownerId?: string;
  title: string;
  mode: AssistantMode;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface StoredAsset {
  id: string;
  chatId: string;
  name: string;
  kind: 'uploaded' | 'generated';
  mimeType: string;
  dataUrl: string;
  prompt?: string;
  aspectRatio?: AspectRatio;
  createdAtMs: number;
}

export interface ConsoleEntry {
  id: string;
  level: 'log' | 'warn' | 'error' | 'info';
  message: string;
  timestampMs: number;
}

export interface AstSymbol {
  name: string;
  kind: 'function' | 'class' | 'variable' | 'import' | 'export' | 'interface' | 'type' | 'component';
  line: number;
  params?: number;
  exported?: boolean;
  async?: boolean;
}

export interface AstInspectionResult {
  valid: boolean;
  error?: string;
  errorLine?: number;
  stats: {
    lines: number;
    functions: number;
    classes: number;
    imports: number;
    exports: number;
    jsxElements: number;
    consoleLogs: number;
    varDeclarations: number;
    complexityEstimate: number;
  };
  symbols: AstSymbol[];
  suggestions: string[];
}

export type AstRefactorAction =
  | 'var-to-const-let'
  | 'strip-console-logs'
  | 'add-jsdoc'
  | 'arrow-functions'
  | 'cleanup-unused';

export interface AstRefactorResult {
  code: string;
  changed: boolean;
  summary: string[];
  error?: string;
}

export const MODE_LABELS: Record<AssistantMode, { title: string; subtitle: string }> = {
  standard: { title: 'Standard Fast', subtitle: 'Swift answers and clean live code' },
  architecture: { title: 'Deep Architecture', subtitle: 'Thorough systems design and structured apps' },
  research: { title: 'Web Research Agent', subtitle: 'Live web search with cited sources' },
  image: { title: 'Image Generation', subtitle: 'Create clean, watermark-free visuals' },
};
