import Base from "./base";

export interface FieldConfig {
  type: any;
  immutable?: boolean;
  optional?: boolean;
  required?: boolean;
  default?: any;
  enum?: readonly any[];
  max?: number;
  min?: number;
  beforeChecks?: (value: any) => any;
  afterChecks?: (value: any) => any;
  validate?: (value: any) => void;
  keys?: Record<string, FieldConfig | Function>; // Object properties, or every key of an open Object/Map
  properties?: Record<string, FieldConfig | Function>; // same as above
  values?: FieldConfig | Function;   // Array/Set items, or every value of an open Object/Map
  coerce?: boolean;
  [key: string]: any;
}

export interface SchemaDefinition {
  [key: string]: Function | FieldConfig;
}

export interface parserConfig {
  safe?: boolean;
}

export interface BaseConstructor {
  schema: SchemaDefinition;
  immutable?: boolean;
  version?: number;
  __proxyHandler?: ProxyHandler<any>;
}

export interface errorObject {
  message: string;
  source?: string | Function;
  path?: string;
  expected?: any;
  received?: any;
  code?: string;
}


// ==================== TYPE INFERENCE ====================

export function Union<
  T extends readonly (abstract new (...args: any) => any)[]
>(...args: T) {
  if (args.length === 0) throw new Error("Union must have at least one type");
  return class union extends ModelCoreUnion {
    static override unionTypes: T = args
    constructor() {
      super(...args)
      return this as InstanceType<T[number]>;
    }
  };
}

const allTypes = [Array, Set, Map, Object, String, Number, Boolean, Date,
  BigInt64Array, Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array,
  Symbol, Function, Promise, WeakMap, WeakSet, RegExp, Error, ArrayBuffer, DataView, SharedArrayBuffer, BigInt] as const;

export class ModelCoreUnion extends Array<any> {
  static unionTypes: readonly any[] = []
}

function UnionOfAllTypes<T extends readonly any[]>(...args: T) {
  if (args.length === 0) throw new Error("Union must have at least one type");
  return class Any extends ModelCoreUnion {
    static override unionTypes: T = args
    constructor() {
      super(...args)
      return this as InstanceType<T[number]>;
    }
    static with(args: any): typeof Any {
      // This will create a new union type that includes the types in the current union, plus the types in args.
      if (!Array.isArray(args)) args = [args];
      for (const arg of args) {
        if (typeof arg !== "function") throw new Error("Any.with only accepts type constructors");
      }

      const currentTypes: any = this.unionTypes;
      const newTypes = [...currentTypes, ...args];
      const newUnion: any = UnionOfAllTypes(...newTypes);
      return newUnion as typeof Any;
    }

    static prioritize(Type: any, index: number = 0) {
      // This will move the type that matches the argument to the front of the unionTypes array, so that it will be prioritized when validating.
      // index is optional, and if provided, will move the type to that index instead of the front.
      const currentTypes: any = [...this.unionTypes];
      const indexOfType = currentTypes.indexOf(Type);
      if (indexOfType === -1) throw new Error(`Type ${Type.name} is not in the union`);
      currentTypes.splice(indexOfType, 1);
      currentTypes.splice(index, 0, Type);
      const newUnion: any = UnionOfAllTypes(...currentTypes);
      return newUnion as typeof Any;
    }
  };
}

export const Any = UnionOfAllTypes(...allTypes);

type UnwrapTypeConstructor<T> =
  T extends { unionTypes: readonly (infer U)[] } ? UnwrapTypeConstructor<U> :
  T extends StringConstructor ? string :
  T extends NumberConstructor ? number :
  T extends BooleanConstructor ? boolean :
  T extends DateConstructor ? Date :
  T extends BigIntConstructor ? bigint :
  T extends SymbolConstructor ? symbol :
  T extends SetConstructor ? Set<any> :
  T extends MapConstructor ? Map<any, any> :
  T extends ArrayConstructor ? any[] :
  T extends ObjectConstructor ? Record<string, any> :
  T extends abstract new (...args: any) => infer R ? R :
  unknown;

type NormalizeField<T> = T extends FieldConfig ? T : { type: T }

type InferFieldConfigRaw<F extends FieldConfig> =
  F['type'] extends typeof Set ? InferSet<F> :
  F['type'] extends typeof Map ? InferMap<F> :
  F['type'] extends typeof Object ? InferObject<F> :
  F['type'] extends typeof Array ? InferArray<F> :
    UnwrapTypeConstructor<F['type']>;

type InferFieldRaw<T> =
  T extends FieldConfig
    ? InferFieldConfigRaw<T>
    : T extends Function
      ? UnwrapTypeConstructor<T>
      : InferFieldConfigRaw<{ type: T } & FieldConfig>;

type OptionalKeys<T extends Record<string, any>> = {
  [K in keyof T]: NormalizeField<T[K]>['optional'] extends true ? K : NormalizeField<T[K]>['required'] extends false ? K : never
}[keyof T];

type RequiredKeys<T extends Record<string, any>> = {
  [K in keyof T]: NormalizeField<T[K]>['optional'] extends true ? never : NormalizeField<T[K]>['required'] extends false ? never : K
}[keyof T];


type InferObject<T extends FieldConfig> =
  T['keys'] extends Record<string, any>
    ? { [K in RequiredKeys<T['keys']>]: InferFieldRaw<T['keys'][K]> } & 
      { [K in OptionalKeys<T['keys']>]?: InferFieldRaw<T['keys'][K]> }
    : T['properties'] extends Record<string, any> ?
      { [K in RequiredKeys<T['properties']>]: InferFieldRaw<T['properties'][K]> } &
      { [K in OptionalKeys<T['properties']>]?: InferFieldRaw<T['properties'][K]> }
    : T['values'] extends FieldConfig | Function
      ? Record<string, InferFieldRaw<T['values']>>
    : Record<string, T['keys']>;

type InferMap<T extends FieldConfig> =
  T['keys'] extends Record<string, any>
    ? Map<string, InferFieldRaw<T['keys'][keyof T['keys']]>>
    : T['properties'] extends Record<string, any>
    ? Map<string, InferFieldRaw<T['properties'][keyof T['properties']]>>
    : T['values'] extends FieldConfig | Function
      ? Map<string, InferFieldRaw<T['values']>>
    : Map<string, T['keys']>;

type InferArray<T extends FieldConfig> = T['type'] extends ArrayConstructor ? Array<InferFieldRaw<T['values']>> : any[];

type InferSet<T extends FieldConfig> = T['type'] extends SetConstructor ? Set<InferFieldRaw<T['values']>> : Set<any>;

export type SchemaToType<S extends Record<string, any>> = 
  { [K in RequiredKeys<S>]: InferFieldRaw<S[K]> } & 
  { [K in OptionalKeys<S>]?: InferFieldRaw<S[K]> };

export type Infer<T extends typeof Base> = SchemaToType<T['schema']>;
