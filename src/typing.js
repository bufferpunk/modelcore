// ==================== TYPE INFERENCE ====================
export function Union(...args) {
    var _a;
    if (args.length === 0)
        throw new Error("Union must have at least one type");
    return _a = class union extends ModelCoreUnion {
            constructor() {
                super(...args);
                return this;
            }
        },
        _a.unionTypes = args,
        _a;
}
const allTypes = [Array, Set, Map, Object, String, Number, Boolean, Date,
    BigInt64Array, Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array,
    Symbol, Function, Promise, WeakMap, WeakSet, RegExp, Error, ArrayBuffer, DataView, SharedArrayBuffer, BigInt];
export class ModelCoreUnion extends Array {
}
ModelCoreUnion.unionTypes = [];
function UnionOfAllTypes(...args) {
    var _a;
    if (args.length === 0)
        throw new Error("Union must have at least one type");
    return _a = class Any extends ModelCoreUnion {
            constructor() {
                super(...args);
                return this;
            }
            static with(args) {
                // This will create a new union type that includes the types in the current union, plus the types in args.
                if (!Array.isArray(args))
                    args = [args];
                for (const arg of args) {
                    if (typeof arg !== "function")
                        throw new Error("Any.with only accepts type constructors");
                }
                const currentTypes = this.unionTypes;
                const newTypes = [...currentTypes, ...args];
                const newUnion = UnionOfAllTypes(...newTypes);
                return newUnion;
            }
            static prioritize(Type, index = 0) {
                // This will move the type that matches the argument to the front of the unionTypes array, so that it will be prioritized when validating.
                // index is optional, and if provided, will move the type to that index instead of the front.
                const currentTypes = [...this.unionTypes];
                const indexOfType = currentTypes.indexOf(Type);
                if (indexOfType === -1)
                    throw new Error(`Type ${Type.name} is not in the union`);
                currentTypes.splice(indexOfType, 1);
                currentTypes.splice(index, 0, Type);
                const newUnion = UnionOfAllTypes(...currentTypes);
                return newUnion;
            }
        },
        _a.unionTypes = args,
        _a;
}
export const Any = UnionOfAllTypes(...allTypes);
