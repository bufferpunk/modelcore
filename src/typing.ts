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
  keys?: Record<string, FieldConfig | Function>;
  properties?: Record<string, FieldConfig | Function>;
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

export class ModelCoreUnion extends Array<any> {
  static unionTypes: readonly any[] = []
}

type UnwrapTypeConstructor<T> =
  T extends { unionTypes: readonly any[] } ? InstanceType<T['unionTypes'][number]> :
  T extends StringConstructor ? string :
  T extends NumberConstructor ? number :
  T extends BooleanConstructor ? boolean :
  T extends DateConstructor ? Date :
  T extends SetConstructor ? Set<any> :
  T extends MapConstructor ? Map<any, any> :
  T extends ArrayConstructor ? any[] :
  T extends ObjectConstructor ? Record<string, any> :
  T extends new (...args: any[]) => infer R ? R :
  unknown;

/**
 * Extra values a `coerce: true` field accepts as input, matching what the runtime converts:
 * date strings and timestamps for Date, numeric strings for Number, and the constructor
 * argument of a custom class. String and Boolean coerce anything, so they are not widened,
 * and Unions are left alone because coercing them is discouraged.
 */
type CoercibleFrom<T> =
  T extends { unionTypes: readonly any[] } ? never :
  T extends DateConstructor ? string | number :
  T extends NumberConstructor ? string :
  T extends StringConstructor | BooleanConstructor ? never :
  T extends abstract new (arg: infer A, ...rest: any[]) => any ? A :
  never;

// "output" is the shape of a constructed instance; "input" is what create() accepts.
type Mode = "input" | "output";

type NormalizeField<T> = T extends FieldConfig ? T : { type: T }

// A missing value is replaced by a non-null default, so the field is always set after construction.
type HasDefault<T> = NormalizeField<T> extends { default: infer D } ? (D extends undefined | null ? false : true) : false;

type IsOptional<T> =
  NormalizeField<T> extends { optional: true } ? true :
  NormalizeField<T> extends { required: false } ? true :
  false;

type IsOptionalIn<T, M extends Mode> =
  HasDefault<T> extends true ? (M extends "input" ? true : false) : IsOptional<T>;

type InferFieldConfigRaw<F extends FieldConfig, M extends Mode> =
  F['type'] extends typeof Set ? InferSet<F, M> :
  F['type'] extends typeof Map ? InferMap<F, M> :
  F['type'] extends typeof Object ? InferObject<F, M> :
  F['type'] extends typeof Array ? InferArray<F, M> :
  M extends "input"
    ? UnwrapTypeConstructor<F['type']> | (F extends { coerce: true } ? CoercibleFrom<F['type']> : never)
    : UnwrapTypeConstructor<F['type']>;

type InferFieldRaw<T, M extends Mode> =
  T extends FieldConfig
    ? InferFieldConfigRaw<T, M>
    : T extends Function
      ? UnwrapTypeConstructor<T>
      : InferFieldConfigRaw<{ type: T } & FieldConfig, M>;

type OptionalKeys<T extends Record<string, any>, M extends Mode> = {
  [K in keyof T]: IsOptionalIn<T[K], M> extends true ? K : never
}[keyof T];

type RequiredKeys<T extends Record<string, any>, M extends Mode> = {
  [K in keyof T]: IsOptionalIn<T[K], M> extends true ? never : K
}[keyof T];

type InferObject<T extends FieldConfig, M extends Mode> =
  T['keys'] extends Record<string, any>
    ? { [K in RequiredKeys<T['keys'], M>]: InferFieldRaw<T['keys'][K], M> } &
      { [K in OptionalKeys<T['keys'], M>]?: InferFieldRaw<T['keys'][K], M> }
    : T['properties'] extends Record<string, any> ?
      { [K in RequiredKeys<T['properties'], M>]: InferFieldRaw<T['properties'][K], M> } &
      { [K in OptionalKeys<T['properties'], M>]?: InferFieldRaw<T['properties'][K], M> }
    : T['values'] extends FieldConfig | Function
      ? Record<string, InferFieldRaw<T['values'], M>>
    : Record<string, T['keys']>;

type InferMap<T extends FieldConfig, M extends Mode> =
  T['keys'] extends Record<string, any>
    ? Map<string, InferFieldRaw<T['keys'][keyof T['keys']], M>>
    : T['properties'] extends Record<string, any>
    ? Map<string, InferFieldRaw<T['properties'][keyof T['properties']], M>>
    : T['values'] extends FieldConfig | Function
      ? Map<string, InferFieldRaw<T['values'], M>>
    : Map<string, T['keys']>;

type InferArray<T extends FieldConfig, M extends Mode> = T['type'] extends ArrayConstructor ? Array<InferFieldRaw<T['values'], M>> : any[];

type InferSet<T extends FieldConfig, M extends Mode> = T['type'] extends SetConstructor ? Set<InferFieldRaw<T['values'], M>> : Set<any>;

/** Shape of a constructed instance. Fields with a non-null `default` are always present. */
export type SchemaToType<S extends Record<string, any>> =
  { [K in RequiredKeys<S, "output">]: InferFieldRaw<S[K], "output"> } &
  { [K in OptionalKeys<S, "output">]?: InferFieldRaw<S[K], "output"> };

/**
 * What `create()` / `createFrom()` accept. Fields with a non-null `default` may be omitted.
 * `coerce: true` fields also accept what the runtime converts: a string or timestamp for `Date`,
 * a numeric string for `Number`, and the constructor argument of a custom class.
 */
export type SchemaToInputType<S extends Record<string, any>> =
  { [K in RequiredKeys<S, "input">]: InferFieldRaw<S[K], "input"> } &
  { [K in OptionalKeys<S, "input">]?: InferFieldRaw<S[K], "input"> };

export type Infer<T extends typeof Base> = SchemaToType<T['schema']>;

export type InferInput<T extends typeof Base> = SchemaToInputType<T['schema']>;
