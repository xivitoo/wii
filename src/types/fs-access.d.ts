export {};

declare global {
  interface FileSystemPermissionDescriptor {
    mode?: 'read' | 'readwrite';
  }

  interface FileSystemHandle {
    readonly kind: 'file' | 'directory';
    readonly name: string;
    queryPermission?: (descriptor?: FileSystemPermissionDescriptor) => Promise<PermissionState>;
    requestPermission?: (descriptor?: FileSystemPermissionDescriptor) => Promise<PermissionState>;
    isSameEntry?: (other: FileSystemHandle) => Promise<boolean>;
  }

  interface FileSystemFileHandle extends FileSystemHandle {
    readonly kind: 'file';
    getFile: () => Promise<File>;
    createWritable: (options?: {keepExistingData?: boolean}) => Promise<FileSystemWritableFileStream>;
  }

  interface FileSystemDirectoryHandle extends FileSystemHandle {
    readonly kind: 'directory';
    getDirectoryHandle: (name: string, options?: {create?: boolean}) => Promise<FileSystemDirectoryHandle>;
    getFileHandle: (name: string, options?: {create?: boolean}) => Promise<FileSystemFileHandle>;
    removeEntry: (name: string, options?: {recursive?: boolean}) => Promise<void>;
    resolve: (possibleDescendant: FileSystemHandle) => Promise<string[] | null>;
    entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    values: () => AsyncIterableIterator<FileSystemHandle>;
    keys: () => AsyncIterableIterator<string>;
    [Symbol.asyncIterator]: () => AsyncIterableIterator<[string, FileSystemHandle]>;
  }

  interface FileSystemWritableFileStream extends WritableStream {
    write: (data: BufferSource | Blob | string | {type: 'write' | 'seek' | 'truncate'; data?: BufferSource | Blob | string; position?: number; size?: number}) => Promise<void>;
    seek: (position: number) => Promise<void>;
    truncate: (size: number) => Promise<void>;
  }

  interface OpenFilePickerOptions {
    multiple?: boolean;
    excludeAcceptAllOption?: boolean;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }

  interface DirectoryPickerOptions {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: 'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos' | FileSystemHandle;
  }

  interface Window {
    showDirectoryPicker?: (options?: DirectoryPickerOptions) => Promise<FileSystemDirectoryHandle>;
    showOpenFilePicker?: (options?: OpenFilePickerOptions) => Promise<FileSystemFileHandle[]>;
  }
}
