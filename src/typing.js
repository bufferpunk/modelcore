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
const allTypes = [String, Number, Boolean, Date, Object, Array, Set, Map,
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
        },
        _a.unionTypes = args,
        _a;
}
export const Any = UnionOfAllTypes(...allTypes);
