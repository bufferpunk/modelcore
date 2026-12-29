import { ModelCoreUnion, ModelCoreError, TypeValidationError, RequiredError, ImmutablePropertyError, ImmutableObjectError, RangeError, EnumValueError, SchemaDefinitionError, isNone, buildError, normalizeConf, createProxyHandler, createArrayHandler, createSetHandler, createObjectHandler, createMapHandler, ValidationError } from "../index.js";
import { parsePath } from "./errors.js";
import { setOwnEntry } from "./utils.js";
const handlerCache = new WeakMap();
/**
 * Convert a value for `coerce: true`. Primitive wrappers are called without `new`:
 * `new Number("1")` is a boxed object that fails `===` and `typeof` checks.
 * A blank string is not a number (Number("") is 0), and BigInt() throws on bad input.
 */
function coerceTo(type, value) {
    if (type === Number)
        return typeof value === "string" && value.trim() === "" ? NaN : Number(value);
    if (type === String)
        return String(value);
    if (type === Boolean)
        return Boolean(value);
    if (type === BigInt) {
        try {
            return BigInt(value);
        }
        catch {
            return value;
        }
    }
    if (type === Symbol)
        return Symbol(value);
    return new type(value);
}
function isInvalidNumberOrDate(value) {
    return (typeof value === "number" && Number.isNaN(value)) || (value instanceof Date && Number.isNaN(value.getTime()));
}
export default class Base {
    constructor(obj, parseConfig) {
        this.update(obj, parseConfig, true);
        const ctor = this.constructor;
        return new Proxy(this, ctor.__proxyHandler || (ctor.__proxyHandler = createProxyHandler(ctor)));
    }
    static addValidationHandler(handlerName, handler) {
        const ctor = this;
        if (!ctor.validationHandlers)
            ctor.validationHandlers = new Map();
        if (!ctor.validationHandlers.has(handlerName))
            ctor.validationHandlers.set(handlerName, handler);
    }
    static removeValidationHandler(handlerName) {
        const ctor = this;
        if (ctor.validationHandlers && ctor.validationHandlers.has(handlerName))
            ctor.validationHandlers.delete(handlerName);
    }
    static createFrom(obj, parseConfig) {
        return new this(obj, parseConfig);
    }
    static create(obj, parseConfig) {
        return new this(obj, parseConfig);
    }
    toPlain(obj = this) {
        const seen = new WeakMap();
        const convert = (value) => {
            if (value === null || typeof value !== "object")
                return value;
            if (seen.has(value))
                return seen.get(value);
            if (value instanceof Error)
                return value;
            if (value instanceof Date)
                return new Date(value.getTime());
            if (Array.isArray(value)) {
                const arr = [];
                seen.set(value, arr);
                for (let i = 0; i < value.length; i++)
                    arr[i] = convert(value[i]);
                return arr;
            }
            if (value instanceof Set) {
                const arr = [];
                seen.set(value, arr);
                value.forEach((item) => arr.push(convert(item)));
                return arr;
            }
            if (value instanceof Map) {
                const rec = {};
                seen.set(value, rec);
                value.forEach((item, key) => setOwnEntry(rec, String(key), convert(item)));
                return rec;
            }
            const plain = {};
            seen.set(value, plain);
            for (const key of Object.keys(value)) {
                if (value instanceof Base && (key === "ERRORS" || key === "HAS_ERRORS" || key === "TRACE_TREE"))
                    continue;
                setOwnEntry(plain, key, convert(value[key]));
            }
            return plain;
        };
        return convert(obj);
    }
    json() { return JSON.stringify(this.toPlain(this)); }
    update(obj, parseConfig, isNew = false) {
        const ctor = this.constructor;
        try {
            if (!obj || typeof obj !== "object")
                throw TypeError("Input must be an object");
            const hadErrors = ("HAS_ERRORS" in this && this.HAS_ERRORS);
            this.setProperties(ctor.schema, obj, isNew, hadErrors);
            if ("HAS_ERRORS" in this && this.HAS_ERRORS) {
                const TRACE_TREE = this.toPlain(this);
                let firstError = null;
                for (const path of this.ERRORS.keys()) {
                    const problem = this.ERRORS.get(path);
                    if (!firstError)
                        firstError = problem;
                    if (!path)
                        continue;
                    const pathParts = [...problem.path];
                    if (pathParts.length === 0)
                        continue;
                    const parent = pathParts.length > 1 ? pathParts.slice(0, -1).reduce((o, key) => o?.[key], TRACE_TREE) : null;
                    if (parent) {
                        parent[pathParts.pop()] = problem;
                    }
                    else {
                        TRACE_TREE[pathParts[0]] = problem;
                    }
                }
                if (isNew)
                    this.TRACE_TREE = TRACE_TREE;
                else
                    this.__safeSet__("TRACE_TREE", TRACE_TREE);
                throw firstError;
            }
        }
        catch (e) {
            if (!parseConfig?.safe)
                throw e;
        }
    }
    setError(errObj, isNew = false) {
        if (!isNew) {
            this.__safeSet__("HAS_ERRORS", true);
            if (!("ERRORS" in this))
                this.__safeSet__("ERRORS", new Map());
        }
        else {
            this.HAS_ERRORS = true;
            if (!("ERRORS" in this))
                this.ERRORS = new Map();
        }
        this.ERRORS.set(errObj?.path ? errObj?.path.join('.') : "", errObj);
    }
    removeError(path) {
        if (!this.HAS_ERRORS)
            return;
        if ("ERRORS" in this && this.ERRORS instanceof Map) {
            if (!this.ERRORS.has(path))
                return;
            this.ERRORS.delete(path);
            if (this.ERRORS.size === 0) {
                delete this.ERRORS;
                delete this.HAS_ERRORS;
                if ("TRACE_TREE" in this)
                    delete this.TRACE_TREE;
            }
        }
    }
    setProperties(schema, data, isNew = false, hadErrors = false) {
        const ctor = this.constructor;
        if (ctor.immutable && !isNew)
            throw buildError(ImmutableObjectError, `Cannot update immutable object of type ${ctor.name}`, ctor.name, "", null, data, "IMMUTABLE_CLASS_UPDATE");
        for (const key in schema) {
            if (!isNew && !(key in data))
                continue;
            const conf = schema[key];
            const value = data[key];
            try {
                const result = this.runValidate(conf, value, key, isNew, hadErrors);
                if (isNew)
                    this[key] = result;
                else
                    this.__safeSet__(key, result);
            }
            catch (e) {
                this.setError(e, isNew);
            }
        }
    }
    runValidate(confPassed, valuePassed, path, isNew, hadErrors) {
        const { conf, value } = this.validateType(confPassed, valuePassed, path, hadErrors);
        let toReturn;
        const unionTypes = conf.type === ModelCoreUnion ? new conf.type() : conf.type.prototype instanceof ModelCoreUnion ? new conf.type() : null;
        const isArray = (conf.type === Array ||
            (unionTypes && unionTypes.some((t) => t === Array || t.prototype instanceof Array))
            || (!unionTypes && conf.type.prototype instanceof Array)) && value instanceof Array;
        const isSet = (!isArray && (conf.type === Set ||
            (unionTypes && unionTypes.some((t) => t === Set || t.prototype instanceof Set))
            || (!unionTypes && conf.type.prototype instanceof Set))) && value instanceof Set;
        const isMap = (!isArray && !isSet &&
            (conf.type === Map || (unionTypes && unionTypes.some((t) => t === Map || t.prototype instanceof Map))))
            && value instanceof Map;
        const isObject = (!isArray && !isSet &&
            (conf.type === Object || (unionTypes && unionTypes.some((t) => t === Object)))) &&
            Object.prototype.toString.call(value) === "[object Object]";
        if (isArray || isSet) {
            if (!conf.values)
                throw buildError(SchemaDefinitionError, `Missing array value configuration at ${path}`, this.runValidate, path, Object, value, "SCHEMA_DEFINITION_ERROR");
            let realType;
            if (isArray)
                realType = unionTypes ? unionTypes.find((t) => t === Array || t.prototype instanceof Array) : conf.type;
            else
                realType = unionTypes ? unionTypes.find((t) => t === Set || t.prototype instanceof Set) : conf.type;
            toReturn = new realType();
            const arrValue = isArray ? value : Array.from(value);
            for (let i = 0; i < arrValue.length; i++) {
                const validated = this.runValidate(conf.values, arrValue[i], `${path}[${i}]`, isNew, hadErrors);
                if (isSet)
                    toReturn.add(validated);
                else
                    toReturn[i] = validated;
            }
            let handler;
            if (!isNew) {
                let cache = handlerCache.get(this);
                if (!cache) {
                    cache = new Map();
                    handlerCache.set(this, cache);
                }
                handler = cache.get(path);
                if (!handler) {
                    handler = isArray ? createArrayHandler(this, conf.values, path) : createSetHandler(this, conf.values, path);
                    cache.set(path, handler);
                }
            }
            else {
                handler = isArray ? createArrayHandler(this, conf.values, path) : createSetHandler(this, conf.values, path);
            }
            toReturn = new Proxy(toReturn, handler);
        }
        else if (isObject || isMap) {
            if (!conf.keys && !conf.properties && !conf.values)
                throw buildError(SchemaDefinitionError, `Object properties schema definition missing for '${path}'`, this.runValidate, path, Object, conf, 'SCHEMA_DEFINITION_ERROR');
            const obj = isObject ? {} : new Map();
            for (const childKey in conf.keys || conf.properties || {}) {
                const childConf = (conf.keys || conf.properties || {})[childKey];
                const childVal = this.runValidate(childConf, isObject ? value?.[childKey] : value.get(childKey), `${path}.${childKey}`, isNew, hadErrors);
                if (isObject)
                    obj[childKey] = childVal;
                else
                    obj.set(childKey, childVal);
            }
            if (!conf.keys && !conf.properties) {
                // Open record: every own key is validated against `values`, like Array items.
                const childKeys = isObject ? Object.keys(value) : Array.from(value.keys());
                for (const childKey of childKeys) {
                    const raw = isObject ? value[childKey] : value.get(childKey);
                    const childVal = this.runValidate(conf.values, raw, `${path}.${childKey}`, isNew, hadErrors);
                    if (isObject)
                        setOwnEntry(obj, childKey, childVal);
                    else
                        obj.set(childKey, childVal);
                }
            }
            let handler;
            if (!isNew) {
                let cache = handlerCache.get(this);
                if (!cache) {
                    cache = new Map();
                    handlerCache.set(this, cache);
                }
                handler = cache.get(path);
                if (!handler) {
                    handler = isObject ? createObjectHandler(this, conf, path) : createMapHandler(this, conf, path);
                    cache.set(path, handler);
                }
            }
            else {
                handler = isObject ? createObjectHandler(this, conf, path) : createMapHandler(this, conf, path);
            }
            toReturn = new Proxy(obj, handler);
        }
        else
            toReturn = value;
        if (conf.immutable && !isNew) {
            const p = path.match(/[^.[\]]+/g)?.reduce((o, key) => o?.[key], this);
            if (!isNone(p) && p !== toReturn)
                throw buildError(ImmutablePropertyError, `Cannot update immutable property '${path}'`, this.constructor.name, path, null, value, "IMMUTABLE_PROPERTY_UPDATE");
        }
        try {
            if (conf.validate && typeof conf.validate === "function")
                conf.validate(toReturn);
        }
        catch (e) {
            if (!(e.constructor.prototype instanceof ModelCoreError))
                throw buildError(ValidationError, e.message || `Validation failed at '${path}'`, this.constructor.name, path, conf.type, toReturn, "VALIDATION_FAILED");
            else if (!e.path || e.path.join('.') !== path) {
                e.path = parsePath(path);
                throw e;
            }
            else
                throw e;
        }
        if (hadErrors)
            this.removeError(path);
        return toReturn;
    }
    validateType(cnf, value, path, hadErrors) {
        const conf = normalizeConf(cnf, path);
        const ctor = this.constructor;
        const unionTypes = conf.type === ModelCoreUnion ? new conf.type() : conf.type.prototype instanceof ModelCoreUnion ? new conf.type() : null;
        if (conf.beforeChecks && typeof conf.beforeChecks === "function") {
            try {
                const newVal = conf.beforeChecks(value);
                if (!isNone(newVal) || conf.optional)
                    value = newVal;
            }
            catch (e) {
                if (!(e.constructor.prototype instanceof ModelCoreError))
                    throw buildError(ValidationError, e.message || `Validation failed at '${path}'`, this.constructor.name, path, conf.type, value, "VALIDATION_FAILED");
                else if (!e.path || e.path.join('.') !== path) {
                    e.path = parsePath(path);
                    throw e;
                }
                else
                    throw e;
            }
        }
        if (isNone(value)) {
            if (!isNone(conf.default))
                value = typeof conf.default === 'function' ? conf.default() : conf.default;
            if (isNone(value)) {
                if (conf.optional || conf.required === false)
                    return { conf, value };
                if (conf.required === true || conf.optional === false || ctor.autorequire || ctor.autorequire === undefined)
                    throw buildError(RequiredError, `Missing required property at '${path}'`, this.validateType, path, conf.type, value, "REQUIRED_PROPERTY_MISSING");
                return { conf, value };
            }
        }
        const isOfType = () => {
            return (unionTypes && unionTypes.some((t) => value.constructor === t)) || value.constructor === conf.type;
        };
        if (!isOfType()) {
            // Attempt to coerce the value to the correct type if possible. Valuable for date strings from a json for example
            if (conf.coerce)
                value = !unionTypes ? coerceTo(conf.type, value) : (() => {
                    // Javascript will most probably coerce in an invalid way, like `new Array({}) = [{}]`,
                    // instead of throwing, so each candidate is checked and the next type tried.
                    // Avoid coercion on Unions unless you're sure about the input, as it can lead to unexpected results.
                    // You can instead use beforeChecks() hook to preprocess the value for safety and control.
                    for (const t of unionTypes) {
                        const coerced = coerceTo(t, value);
                        if (!isNone(coerced) && coerced.constructor === t && !isInvalidNumberOrDate(coerced))
                            return coerced;
                    }
                    return value;
                })();
            if (!isOfType())
                throw buildError(TypeValidationError, `Invalid type at '${path}', expected ${conf.type.name}, got ${value.constructor.name}`, this.constructor.name, path, conf.type, value, "INVALID_TYPE");
        }
        // NaN and Invalid Date carry the right constructor, so the type check alone lets them through.
        if (isInvalidNumberOrDate(value))
            throw buildError(TypeValidationError, `Invalid ${value instanceof Date ? "date" : "number"} at '${path}'`, this.constructor.name, path, conf.type, value, "INVALID_TYPE");
        if ((conf.max !== undefined) && (value.length ? value.length > conf.max : value > conf.max))
            throw buildError(RangeError, `Value too large for '${path}', maximum: ${conf.max}`, this.validateType, path, conf.max, value, "VALUE_TOO_LARGE");
        if ((conf.min !== undefined) && (value.length ? value.length < conf.min : value < conf.min))
            throw buildError(RangeError, `Value too small for '${path}', minimum: ${conf.min}`, this.validateType, path, conf.min, value, "VALUE_TOO_SMALL");
        if (conf.enum && !conf.enum.includes(value))
            throw buildError(EnumValueError, `Invalid value for '${path}', expected one of: ${conf.enum.join(", ")}`, this.validateType, path, conf.enum, value, "INVALID_ENUM_VALUE");
        if (ctor.validationHandlers)
            for (const [, handler] of ctor.validationHandlers)
                try {
                    if (typeof handler === "function")
                        handler(conf, value, path);
                }
                catch (e) {
                    if (!(e.constructor.prototype instanceof ModelCoreError))
                        throw buildError(ValidationError, e.message || `Validation failed at '${path}'`, this.constructor.name, path, conf.type, value, "VALIDATION_FAILED");
                    else if (!e.path || e.path.join('.') !== path) {
                        e.path = parsePath(path);
                        throw e;
                    }
                    else
                        throw e;
                }
        if (conf.afterChecks && typeof conf.afterChecks === "function") {
            try {
                const newVal = conf.afterChecks(value);
                if (!isNone(newVal) || conf.optional)
                    value = newVal;
            }
            catch (e) {
                if (!(e.constructor.prototype instanceof ModelCoreError))
                    throw buildError(ValidationError, e.message || `Validation failed at '${path}'`, this.constructor.name, path, conf.type, value, "VALIDATION_FAILED");
                else if (!e.path || e.path.join('.') !== path) {
                    e.path = parsePath(path);
                    throw e;
                }
                else
                    throw e;
            }
        }
        if (hadErrors)
            this.removeError(path);
        return { conf, value };
    }
}
