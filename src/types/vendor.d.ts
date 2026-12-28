declare module 'utif' {
  export interface IFD {
    width: number;
    height: number;
    [key: string]: unknown;
  }
  const UTIF: {
    decode: (buffer: ArrayBuffer | Uint8Array) => IFD[];
    decodeImage: (buffer: ArrayBuffer | Uint8Array, ifd: IFD) => void;
    toRGBA8: (ifd: IFD) => Uint8Array;
  };
  export default UTIF;
}

declare module 'heic-convert' {
  interface HeicConvertOptions {
    buffer: Buffer | Uint8Array;
    format: 'JPEG' | 'PNG';
    quality?: number;
  }
  const heicConvert: (options: HeicConvertOptions) => Promise<Buffer>;
  export default heicConvert;
}
