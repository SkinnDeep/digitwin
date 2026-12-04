declare module 'occt-import-js' {
  export interface OcctReadStepParams {
    linearUnit?: 'millimeter' | 'centimeter' | 'meter' | 'inch' | 'foot';
    linearDeflectionType?: 'bounding_box_ratio' | 'absolute_value';
    linearDeflection?: number;
    angularDeflection?: number;
  }

  export interface OcctModule {
    ReadStepFile(buffer: Uint8Array, params?: OcctReadStepParams): {
      success: boolean;
      meshes: Array<{
        name?: string;
        color?: [number, number, number];
        attributes?: {
          position?: { array?: ArrayLike<number> };
          normal?: { array?: ArrayLike<number> };
        };
        index?: { array?: ArrayLike<number> };
      }>;
    };
  }

  export default function occtimportjs(options?: {
    locateFile?: (path: string, prefix: string) => string;
  }): Promise<OcctModule>;
}
