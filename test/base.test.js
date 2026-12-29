import test from "node:test";
import assert from "node:assert/strict";
import { Base, Union, Any, buildError, ValueError, ValidationError, SchemaDefinitionError, TypeValidationError } from "../index.ts";

/* Tests to verify core functionality. You can add more as needed. Send a PR to be included. */

test("validates fields, applies defaults, and runs hooks", () => {
  class User extends Base {
    static schema = {
      name: {
        type: String,
        min: 2,
        max: 100,
        optional: true,
        beforeChecks: (value) => typeof value === "string" ? value.trim() : value,
        afterChecks: (value) => value.replace(/\s+/g, " ")
      },
      status: {
        type: String,
        enum: ["active", "inactive"],
        default: "active",
        beforeChecks: (value) => typeof value === "string" ? value.toLowerCase() : value
      },
      confirmed: { type: Boolean, optional: true, default: false },
      profile: {
        type: Object,
        default: {},
        keys: {
          role: { type: String, enum: ["admin", "editor"], default: "editor" }
        }
      },
      tags: {
        type: Array,
        default: [],
        values: {
          type: String,
          beforeChecks: (value) => typeof value === "string" ? value.trim() : value
        }
      }
    };
  }

  const user = new User({  name: "  John   Doe  ", status: "active" });

  assert.equal(user.name, "John Doe");
  assert.equal(user.status, "active");
  assert.equal(user.confirmed, false);
  assert.deepEqual(user.profile, { role: "editor" });
  assert.deepEqual(user.tags, []);
  assert.deepEqual(user.toPlain(), {
    name: "John Doe",
    status: "active",
    confirmed: false,
    profile: { role: "editor" },
    tags: [],
  });
});

test("update merges existing values and revalidates", () => {
  class User extends Base {
    static schema = {
      name: { type: String },
      role: { type: String, enum: ["admin", "editor"], default: "editor" },
      confirmed: { type: Boolean, optional: true, default: false }
    };
  }

  const user = new User({ name: "John" });
  user.update({ role: "admin" });

  assert.equal(user.name, "John");
  assert.equal(user.role, "admin");
  assert.equal(user.confirmed, false);
});

test("immutable properties reject updates", () => {
  class User extends Base {
    static schema = {
      name: { type: String, immutable: true },
      profile: {
        type: Object,
        default: { role: "editor" },
        keys: { role: { type: String, immutable: true } }
      }
    };
  }


  assert.throws(() => {
    const user = new User({ name: "John" });
    user.update({ name: "Jane" });
  }, /Cannot update immutable property 'name'/);
  assert.throws(() => {
    const user = new User({ name: "John" });
    user.name = "Jane";
  }, /Cannot update immutable property 'name'/);
  assert.throws(() => {
    const user = new User({ name: "John" });
    user.profile.role = "admin";
  }, /Cannot update immutable property 'profile.role'/);
});

test("supports custom base model inheritance", () => {
  class BaseModel extends Base {
    save() {
      return "saved";
    }
  }

  class User extends BaseModel {
    static collection = "users";
    static schema = {
      name: { type: String }
    };
  }

  const user = new User({ name: "John" });

  assert.equal(user.save(), "saved");
  assert.equal(user.name, "John");
  assert.equal(User.collection, "users");
});

test("coerce Date when coerce true", () => {
  class Item extends Base {
    static schema = { createdAt: { type: Date, coerce: true } };
  }

  const it = new Item({ createdAt: "2020-01-01T00:00:00Z" });
  assert.ok(it.createdAt instanceof Date);
});

test("number min/max enforces on update", () => {
  class P extends Base {
    static schema = { price: { type: Number, min: 0, max: 100 } };
  }

  const p = new P({ price: 50 });
  assert.doesNotThrow(() => p.update({ price: 100 }));
  assert.throws(() => p.update({ price: 200 }), /Value too large for 'price'/);
});

test("string min/max length enforces on update", () => {
  class S extends Base {
    static schema = { username: { type: String, min: 3, max: 10 } };
  }

  const s = new S({ username: "user" });
  assert.doesNotThrow(() => s.update({ username: "newuser" }));
  assert.throws(() => s.update({ username: "ab" }), /Value too small for 'username'/);
  assert.throws(() => s.update({ username: "thisisaverylongusername" }), /Value too large for 'username'/);
});

test("enum invalid on construct throws", () => {
  class R extends Base {
    static schema = { role: { type: String, enum: ["a", "b"] } };
  }

  assert.throws(() => new R({ role: "c" }), /Invalid value for 'role'/);
});

test("safe parseConfig swallows errors during construction", () => {
  class S extends Base {
    static schema = { name: { type: String } };
  }

  // Should not throw when safe:true even though required field is missing/invalid
  assert.doesNotThrow(() => new S({}, { safe: true }));
  const s = new S({}, { safe: true });
  assert.equal("name" in s, false);
});

test("class-level immutability blocks direct assignment", () => {
  class I extends Base {
    static immutable = true;
    static schema = { name: { type: String, optional: true } };
  }

  const i = new I({ name: "alice" });
  assert.throws(() => { i.name = "bob"; }, /Cannot update immutable object of type I/);
  assert.throws(() => i.update({ name: "bob"}), /Cannot update immutable object of type I/);
});

test("array with no values schema throws", () => {
  class A extends Base { static schema = { tags: Array } }
  assert.throws(() => new A({ tags: ["Some", "Tags"] }), /Missing array value configuration/)
})

test("reassigning array property revalidates and persists values", () => {
  class A extends Base {
    static schema = {
      tags: {
        type: Array,
        default: [],
        values: { type: String, beforeChecks: (v) => typeof v === "string" ? v.trim() : v }
      }
    };
  }

  const a = new A({ tags: ["init"] });
  a.tags = ["  new ", " other "];
  assert.equal(a.tags[0], "new");
  assert.equal(a.tags[1], "other");
});

test("custom Email type preserves instance shape and nested subscribers", () => {
  class Email extends String {
    constructor(email) {
      if (!/^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z]{2,})+$/.test(email)) throw new Error("Invalid email");
      super(email.trim().toLowerCase());
    }
  }

  class User extends Base {
    static schema = {
      channel: {
        type: Object,
        keys: {
          name: { type: String },
          email: { type: Email, optional: true },
          subscribers: {
            type: Array,
            optional: true,
            default: [],
            values: {
              type: Object,
              keys: {
                name: { type: String },
                email: { type: Email, optional: true }
              }
            }
          }
        }
      }
    };
  }

  const user = User.createFrom({
    channel: {
      name: "email",
      email: new Email("john@example.com"),
      subscribers: [ { name: "Alice", email: new Email("alice@example.com") } ]
    }
  });

  assert.ok(user.channel.email instanceof Email);
  assert.ok(user.channel.subscribers[0].email instanceof Email);
});

test("validated arrays: fill forbidden, push/unshift/splice validate items", () => {
  class A extends Base {
    static schema = {
      tags: {
        type: Array,
        default: [],
        values: { type: String, beforeChecks: (v) => typeof v === "string" ? v.trim() : v }
      }
    };
  }

  const a = new A({ tags: ["init"] });

  // fill is explicitly forbidden
  assert.throws(() => a.tags.fill("x"), /Array.fill\(\) is not allowed/);

  // push/unshift validate items and reject wrong types
  assert.throws(() => a.tags.push(123), /Invalid type/);
  assert.throws(() => a.tags.unshift(123), /Invalid type/);

  // splice add path validates
  assert.throws(() => a.tags.splice(1, 0, 456), /Invalid type/);
});

test("default factories produce distinct values and are applied when missing", () => {
  class Item extends Base {
    static schema = {
      createdAt: { type: Date, default: () => new Date() },
      id: { type: String, default: () => Math.random().toString(36).slice(2) }
    };
  }

  const a = new Item({});
  const b = new Item({});
  assert.ok(a.createdAt instanceof Date && b.createdAt instanceof Date);
  assert.notEqual(a.id, b.id);
});

test("nested validate() throws and blocks construction when required nested key missing", () => {
  class User extends Base {
    static schema = {
      channel: {
        type: Object,
        keys: { name: String, email: { type: String, optional: true } },
        validate: (v) => { if (v.name === 'email' && !v.email) throw new Error('missing email'); }
      }
    };
  }

  assert.throws(() => User.create({ channel: { name: 'email' } }), /missing email/);
});

test("splice delete-only works and does not validate when no items added", () => {
  class C extends Base {
    static schema = { arr: { type: Array, default: [], values: { type: String } } };
  }
  const c = new C({ arr: ['a','b','c'] });
  // delete only
  c.arr.splice(1,1);
  assert.deepEqual(c.arr, ['a','c']);
});

test("array with object values enforce validation on nested objects", () => {
  class C extends Base {
    static schema = {
      arr: {
        type: Array,
        default: [],
        values: {
          type: Object,
          keys: {
            name: { type: String, immutable: true },
            age: { type: Number, min: 0 }
          }
        }
      }
    };
  }

  const c = new C({ arr: [{ name: 'Alice', age: 30 }] });
  assert.doesNotThrow(() => c.arr.push({ name: 'Bob', age: 25 }));
  assert.throws(() => c.arr[0].name = 'Charlie');
  assert.throws(() => c.arr.push({ name: 'Charlie', age: -5 }));
});

test("toPlain returns plain object with all transformations applied", () => {
  class U extends Base {
    static schema = {
      name: { type: String, beforeChecks: (v) => v.trim(), afterChecks: (v) => v.toUpperCase() },
      tags: { type: Array, default: [], values: { type: String, beforeChecks: (v) => v.trim() } }
    };
  }

  const u = new U({ name: '  alice  ', tags: ['  tag1  ', 'tag2'] });
  const obj = u.toPlain();
  assert.deepEqual(obj, { name: 'ALICE', tags: ['tag1', 'tag2'] });
});

test("custom class extending Array works like a normal array", () => {
  class customArray extends Array {
    constructor(...args) {
      super(...args);
    }
  }

  class C extends Base {
    static schema = { arr: { type: customArray, optional: true, default: () => new customArray(), values: { type: String, optional: true } } };
  }

  const c = new C({});
  assert.doesNotThrow(() => c.arr.push('hello'));
  assert.throws(() => c.arr.fill('x'), /Array.fill\(\) is not allowed/);
});

test("safe parse returns separate error traces instead of throwing", () => {
  class U extends Base {
    static schema = {
      name: { type: String },
      age: { type: Number, min: 0 }
    };
  }

  const result = new U({ name: 'Alice', age: -5 }, { safe: true });
  assert.equal(result.HAS_ERRORS, true);
  assert.equal(result.ERRORS instanceof Map, true);
  assert.equal(result.ERRORS.size, 1);
  assert.deepEqual(result.ERRORS.get('age').path, ['age']); // failed at age
  assert.equal(result.ERRORS.get('age').code, 'VALUE_TOO_SMALL');
});

test("concat rejects non-array inputs and validates array inputs", () => {
  class A extends Base {
    static schema = {
      tags: {
        type: Array,
        default: [],
        values: { type: String, beforeChecks: (v) => typeof v === 'string' ? v.trim() : v }
      }
    };
  }

  const a = new A({ tags: ['init'] });

  // concat with non-array should throw
  assert.throws(() => { a.tags.concat(123); }, /Can only concat arrays/);

  // concat with arrays should return validated combined array
  const res = a.tags.concat([' new ', 'other']);
  assert.deepEqual(res, ['init', 'new', 'other']);
});

test("concat on custom Array subclass validates and returns array", () => {
  class CustomArray extends Array {
    constructor(...args) { super(...args); }
  }

  class C extends Base {
    static schema = {
      arr: { type: CustomArray, default: () => new CustomArray(), values: { type: String, beforeChecks: (v) => typeof v === 'string' ? v.trim() : v } }
    };
  }

  const c = new C({});
  const out = c.arr.concat([' hello ', ' world']);
  assert.deepEqual(Array.from(out), ['hello', 'world']);
  assert.throws(() => { c.arr.concat(123); }, /Can only concat arrays/);
});

test("unshift with valid items rebuilds indexed properties", () => {
  class A extends Base {
    static schema = {
      tags: { type: Array, default: [], values: { type: String, beforeChecks: (v) => typeof v === 'string' ? v.trim() : v } }
    };
  }

  const a = new A({ tags: ['b'] });
  a.tags.unshift('a');
  assert.equal(a.tags[0], 'a');
  assert.equal(a.tags[1], 'b');
});

test("simple config without whole object", () => {
  class U extends Base {
    static schema = {
      name: String,
      tags: { type: Array, default: [], values: { type: String, beforeChecks: (v) => v.trim() } }
    }
  };

  assert.doesNotThrow(() => new U({ name: 'Alice' }));
  const u = new U({ name: 'Alice' });
  assert.equal(u.name, 'Alice');
  assert.deepEqual(u.tags, []);
})

test("undefined config throws error", () => {
  class U extends Base {
    static schema = {
      name: undefined, // Invalid config
      tags: { type: Array, default: [], values: { type: String, beforeChecks: (v) => v.trim() } }
    }
  };

  assert.throws(() => new U({ name: 'Alice' }), /Invalid schema definition/);
})

test("union functions as intended", () => {
  class U extends Base {
    static schema = {
      name: String,
      tags: { type: Array, default: [], values: String },
      age: Union(String, Number),
      height: { type: Union(Number), coerce: true, optional: true }
    }
  };

  assert.deepEqual(new U({ name: "Alice", age: 1 }).toPlain(), { name: "Alice", tags: [], age: 1, height: undefined })
  assert.throws(() => new U({ name: "Alice", age: [] }), /Invalid type/)
  assert.doesNotThrow(() => new U({ name: "Alice", age: 1, height: "5.5" }))
  assert.deepEqual(new U({ name: "Alice", age: 1, height: "5.5" }).toPlain(), { name: "Alice", tags: [], age: 1, height: 5.5 })
})

// ==================== VALIDATION HANDLERS ====================

test("validation handler is called during construction and receives correct args", () => {
  const calls = [];
  Base.addValidationHandler("dummy", (conf, value, path) => { calls.push({ conf, value, path }); });

  class U extends Base {
    static schema = { name: { type: String }, age: { type: Number, optional: true } };
  }
  new U({ name: "Alice", age: 30 });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].conf.type, String);
  assert.equal(calls[0].value, "Alice");
  assert.equal(calls[0].path, "name");
  assert.equal(calls[1].conf.type, Number);
  assert.equal(calls[1].value, 30);
  assert.equal(calls[1].path, "age");

  Base.removeValidationHandler("dummy")
});

test("validation handler can reject invalid values", () => {
  Base.addValidationHandler("dummy", (conf, value, path) => {
    if (conf.regex && typeof value === "string" && !conf.regex.test(value))
      throw buildError(ValueError, "regex mismatch", undefined, path, conf.regex, value, "REGEX");
  });

  class U extends Base {
    static schema = { name: { type: String, regex: /^[a-z]+$/ } };
  }

  assert.doesNotThrow(() => new U({ name: "alice" }));
  assert.throws(() => new U({ name: "Alice123" }), /regex mismatch/);
  try { new U({ name: "Alice123" }); assert.fail("should throw"); }
  catch (e) { assert.equal(e.code, "REGEX"); }

  Base.removeValidationHandler("dummy")
});

test("multiple handlers run in registration order", () => {
  const order = [];
  Base.addValidationHandler("dummy", () => { order.push("first"); });
  Base.addValidationHandler("dummy1", () => { order.push("second"); });
  Base.addValidationHandler("dummy2", () => { order.push("third"); });

  class U extends Base { static schema = { name: { type: String } }; }
  new U({ name: "test" });

  assert.deepEqual(order, ["first", "second", "third"]);

  Base.removeValidationHandler("dummy")
  Base.removeValidationHandler("dummy1")
  Base.removeValidationHandler("dummy2")
});

test("handler error propagates with correct metadata", () => {
  Base.addValidationHandler("dummy", (conf, value, path) => {
    throw buildError(ValueError, "custom fail", "myHandler", path, "expected", value, "CUSTOM_CODE");
  });

  class U extends Base { static schema = { x: { type: String } }; }

  try { new U({ x: "bad" }); assert.fail("should throw"); }
  catch (e) {
    assert.ok(e instanceof ValueError);
    assert.equal(e.message, "custom fail");
    assert.equal(e.path.join("."), "x");
    assert.equal(e.expected, "expected");
    assert.equal(e.received, "bad");
    assert.equal(e.code, "CUSTOM_CODE");
  }

  Base.removeValidationHandler("dummy")
});

test("validation handlers run on nested object fields", () => {
  const paths = [];
  Base.addValidationHandler("dummy", (conf, value, path) => { paths.push(path); });

  class U extends Base {
    static schema = {
      name: { type: String },
      profile: {
        type: Object,
        keys: { role: { type: String }, age: { type: Number, optional: true } }
      }
    };
  }
  new U({ name: "Alice", profile: { role: "admin", age: 25 } });

  assert.ok(paths.includes("name"));
  assert.ok(paths.includes("profile.role"));
  assert.ok(paths.includes("profile.age"));

  Base.removeValidationHandler("dummy")
});

test("handler does not affect valid values", () => {
  Base.addValidationHandler("dummy", (conf, value) => {
    if (conf.type === Number && value < 0) throw buildError(ValueError, "no negatives", undefined, "", "", value, "");
  });

  class U extends Base { static schema = { score: { type: Number } }; }
  const u = new U({ score: 42 });
  assert.equal(u.score, 42);
  assert.throws(() => new U({ score: -1 }), /no negatives/);

  Base.removeValidationHandler("dummy")
});

// ==================== AUTOREQUIRE ====================

test("autorequire default (undefined) throws on missing required field", () => {
  const cleanup = Base.autorequire;
  delete Base.autorequire;

  class U extends Base { static schema = { name: { type: String } }; }
  assert.throws(() => new U({}), /Missing required property/);

  Base.autorequire = cleanup;
});

test("autorequire true throws on missing required field", () => {
  const cleanup = Base.autorequire;
  Base.autorequire = true;

  class U extends Base { static schema = { name: { type: String } }; }
  assert.throws(() => new U({}), /Missing required property/);

  Base.autorequire = cleanup;
});

test("autorequire false allows missing required field silently", () => {
  const cleanup = Base.autorequire;
  Base.autorequire = false;

  class U extends Base { static schema = { name: { type: String } }; }
  const u = new U({});
  assert.equal(u.name, undefined);

  Base.autorequire = cleanup;
});

test("autorequire false still respects explicit required:true", () => {
  const cleanup = Base.autorequire;
  Base.autorequire = false;

  class U extends Base { static schema = { name: { type: String, required: true } }; }
  assert.throws(() => new U({}), /Missing required property/);

  Base.autorequire = cleanup;
});

test("autorequire false still respects explicit optional:false", () => {
  const cleanup = Base.autorequire;
  Base.autorequire = false;

  class U extends Base { static schema = { name: { type: String, optional: false } }; }
  assert.throws(() => new U({}), /Missing required property/);

  Base.autorequire = cleanup;
});

test("autorequire true respects required:false opt-out", () => {
  const cleanup = Base.autorequire;
  Base.autorequire = true;

  class U extends Base { static schema = { name: { type: String, required: false } }; }
  assert.doesNotThrow(() => new U({}));

  Base.autorequire = cleanup;
});

test("autorequire true respects optional:true opt-out", () => {
  const cleanup = Base.autorequire;
  Base.autorequire = true;

  class U extends Base { static schema = { name: { type: String, optional: true } }; }
  assert.doesNotThrow(() => new U({}));

  Base.autorequire = cleanup;
});

test("autorequire does not affect fields with defaults", () => {
  const cleanup = Base.autorequire;
  Base.autorequire = false;

  class U extends Base { static schema = { role: { type: String, default: "user" } }; }
  assert.doesNotThrow(() => new U({}));
  const u = new U({});
  assert.equal(u.role, "user");

  Base.autorequire = cleanup;
});

// ==================== SET ====================

test("Set construction with plain values", () => {
  class U extends Base {
    static schema = {
      tags: { type: Set, values: { type: String } }
    };
  }

  const u = new U({ tags: new Set(["a", "b"]) });
  assert.ok(u.tags instanceof Set);
  assert.deepEqual(Array.from(u.tags), ["a", "b"]);
});

test("Set .add() validates items", () => {
  class U extends Base {
    static schema = {
      tags: { type: Set, values: { type: String, beforeChecks: v => v.trim() } }
    };
  }

  const u = new U({ tags: new Set(["a"]) });
  u.tags.add("  b  ");
  assert.equal(u.tags.size, 2);
  // beforeChecks throws on non-string values
  assert.throws(() => u.tags.add(123));
});

test("Set construction with Object values", () => {
  class U extends Base {
    static schema = {
      items: {
        type: Set,
        values: {
          type: Object,
          keys: { name: { type: String }, qty: { type: Number } }
        }
      }
    };
  }

  const u = new U({ items: new Set([{ name: "foo", qty: 1 }]) });
  assert.equal(u.items.size, 1);
});

test("Set rejects non-Set input at construction", () => {
  class U extends Base {
    static schema = {
      tags: { type: Set, values: { type: String } }
    };
  }

  assert.throws(() => new U({ tags: ["x", "y"] }), /Invalid type/);
});

// ==================== MAP ====================

test("Map construction with keys schema", () => {
  class U extends Base {
    static schema = {
      meta: {
        type: Map,
        keys: { role: { type: String }, score: { type: Number, min: 0 } }
      }
    };
  }

  const u = new U({ meta: new Map([["role", "admin"], ["score", 100]]) });
  assert.ok(u.meta instanceof Map);
  assert.equal(u.meta.get("role"), "admin");
  assert.equal(u.meta.get("score"), 100);
});

test("Map .set() validates values against key schema", () => {
  class U extends Base {
    static schema = {
      meta: {
        type: Map,
        keys: { score: { type: Number, min: 0, max: 999, optional: true } }
      }
    };
  }

  const u = new U({ meta: new Map() });
  u.meta.set("score", 50);
  assert.equal(u.meta.get("score"), 50);
  assert.throws(() => u.meta.set("score", -1), /Value too small/);
  assert.throws(() => u.meta.set("score", 1000), /Value too large/);
});

test("Map .get() / .has() / .delete() proxy to underlying Map", () => {
  class U extends Base {
    static schema = {
      meta: {
        type: Map,
        keys: { x: { type: Number } }
      }
    };
  }

  const u = new U({ meta: new Map([["x", 1]]) });
  assert.equal(u.meta.get("x"), 1);
  assert.ok(u.meta.has("x"));
  u.meta.delete("x");
  assert.equal(u.meta.has("x"), false);
});

// ==================== HANDLER SCOPING & DEDUP ====================

test("duplicate handler name is silently ignored", () => {
  const order = [];
  Base.addValidationHandler("dedupTest", () => order.push("first"));
  Base.addValidationHandler("dedupTest", () => order.push("second"));

  class U extends Base { static schema = { x: { type: String } }; }
  new U({ x: "test" });

  assert.deepEqual(order, ["first"]);

  Base.removeValidationHandler("dedupTest");
});

test("handlers are shared via prototype inheritance (no per-class isolation)", () => {
  const calls = [];

  Base.addValidationHandler("shared", () => calls.push("global"));

  class A extends Base {
    static schema = { x: { type: String } };
  }
  class B extends Base {
    static schema = { y: { type: String } };
  }

  new A({ x: "a" });
  new B({ y: "b" });

  assert.equal(calls.length, 2);

  // Adding via subclass mutates the shared Map on Base
  A.addValidationHandler("extra", () => calls.push("extra"));
  new A({ x: "c" });
  assert.ok(calls.length > 2);

  Base.removeValidationHandler("shared");
  Base.removeValidationHandler("extra");
});

// ==================== ERROR METADATA ====================

test("buildError produces error with all metadata fields", () => {
  const e = buildError(ValueError, "test msg", "sourceFn", "path.foo", "expectedVal", "receivedVal", "MY_CODE");
  assert.ok(e instanceof ValueError);
  assert.equal(e.message, "test msg");
  assert.equal(e.source, "sourceFn");
  assert.deepEqual(e.path, ["path", "foo"]);
  assert.equal(e.expected, "expectedVal");
  assert.equal(e.received, "receivedVal");
  assert.equal(e.code, "MY_CODE");
});

test("error.expected contains meaningful values (type, min, max, enum)", () => {
  class U extends Base {
    static schema = {
      name: { type: String, min: 2, max: 10 },
      role: { type: String, enum: ["a", "b"] },
      count: { type: Number, min: 1 }
    };
  }

  try { new U({ name: "x", role: "c", count: 0 }); } catch (e) {
    assert.ok(e.expected != null);
  }
});

test("schema field with { type: undefined } throws SchemaDefinitionError", () => {
  class U extends Base {
    static schema = { name: { type: undefined } };
  }

  assert.throws(
    () => new U({ name: "hello" }),
    (err) => {
      assert.ok(err instanceof SchemaDefinitionError);
      assert.match(err.message, /Invalid schema definition/);
      assert.equal(err.code, "SCHEMA_DEFINITION_ERROR");
      return true;
    }
  );
});

test("schema field with { type: null } throws SchemaDefinitionError", () => {
  class U extends Base {
    static schema = { name: { type: null } };
  }

  assert.throws(
    () => new U({ name: "hello" }),
    (err) => {
      assert.ok(err instanceof SchemaDefinitionError);
      assert.match(err.message, /Invalid schema definition/);
      assert.equal(err.code, "SCHEMA_DEFINITION_ERROR");
      return true;
    }
  );
});

test("schema field with non-function type (e.g. string) throws SchemaDefinitionError", () => {
  class U extends Base {
    static schema = { name: { type: "string" } };
  }

  assert.throws(
    () => new U({ name: "hello" }),
    (err) => {
      assert.ok(err instanceof SchemaDefinitionError);
      assert.match(err.message, /Invalid schema definition/);
      assert.equal(err.code, "SCHEMA_DEFINITION_ERROR");
      return true;
    }
  );
});

test("Union(Array, String) with string value preserves string (no char-split)", () => {
  class U extends Base {
    static schema = {
      val: { type: Union(Array, String), values: String }
    };
  }

  const u = new U({ val: "hello" });
  assert.equal(typeof u.val, "string");
  assert.equal(u.val, "hello");
  assert.equal(Array.isArray(u.val), false);
});

test("Union(Array, String) with array value still validates as array", () => {
  class U extends Base {
    static schema = {
      val: { type: Union(Array, String), values: String }
    };
  }

  const u = new U({ val: ["a", "b"] });
  assert.ok(Array.isArray(u.val));
  assert.deepEqual(Array.from(u.val), ["a", "b"]);
});

test("Number field rejects string without coerce flag", () => {
  class U extends Base {
    static schema = { age: { type: Number } };
  }

  assert.throws(
    () => new U({ age: "42" }),
    (err) => {
      assert.ok(err instanceof TypeValidationError);
      assert.equal(err.code, "INVALID_TYPE");
      return true;
    }
  );
});

test("Number field with coerce: true converts string to number", () => {
  class U extends Base {
    static schema = { age: { type: Number, coerce: true } };
  }

  const u = new U({ age: "42" });
  assert.ok(u.age instanceof Number || typeof u.age === "number");
});

test("Union(Object, String) with string value preserves string (does not run Object keys validations)", () => {
  class U extends Base {
    static schema = {
      val: {
        type: Union(Object, String),
        keys: {
          prop: { type: String, required: true }
        }
      }
    };
  }

  const u = new U({ val: "hello" });
  assert.equal(typeof u.val, "string");
  assert.equal(u.val, "hello");
});

test("Any.prioritize moves a type to the front and returns a different class", () => {
  class Email extends String {}
  const MyAny = Any.with(Email);
  const ret = MyAny.prioritize(Email, 0);
  assert.notEqual(ret, MyAny);
  assert.equal(ret.unionTypes[0], Email);

  class M extends Base {
    static schema = { value: { type: MyAny, optional: true } };
  }
  const m = new M({ value: new Email("a@b.com") });
  assert.ok(m.value instanceof Email);
});

test("Any.with extends Any with custom constructors and validates args", () => {
  class Email extends String {
    constructor(v) { super(String(v).toLowerCase()); }
  }
  const MyAny = Any.with(Email);
  assert.equal(MyAny.unionTypes.includes(Email), true);
  assert.equal(MyAny.unionTypes.length, Any.unionTypes.length + 1);

  class M extends Base {
    static schema = { contact: { type: MyAny, optional: true } };
  }
  const m = new M({ contact: new Email("A@B.COM") });
  assert.ok(m.contact instanceof Email);

  assert.throws(() => Any.with("nope"), /Any.with only accepts type constructors/);
});

test("Passing more than one type to Any.with does not throw and adds all types to unionTypes", () => {
  class Email extends String {}
  class Phone extends String {}
  const MyAny = Any.with(Email, Phone);
  assert.equal(MyAny.unionTypes.includes(Email), true);
  assert.equal(MyAny.unionTypes.includes(Phone), true);
  assert.equal(MyAny.unionTypes.length, Any.unionTypes.length + 2);
});

test("Any accepts supported non-container values and revalidates on set", () => {
  class M extends Base {
    static schema = {
      anyField: { type: Any, optional: true }
    };
  }

  const m = new M({});
  assert.equal(m.anyField, undefined);

  m.anyField = "hello";
  assert.equal(m.anyField, "hello");
  m.anyField = 42;
  assert.equal(m.anyField, 42);
  m.anyField = true;
  assert.equal(m.anyField, true);
  m.anyField = 10n;
  assert.equal(m.anyField, 10n);

  const d = new Date("2020-01-01T00:00:00Z");
  m.anyField = d;
  assert.equal(m.anyField, d);
});

test("Any container values require nested schema like other container types", () => {
  class M extends Base {
    static schema = {
      anyField: { type: Any, optional: true },
      anyRecord: { type: Any, optional: true, values: String },
      anyList: { type: Any, optional: true, values: String },
      anySet: { type: Any, optional: true, values: String }
    };
  }

  assert.throws(() => new M({ anyField: [1, 2] }), /Missing array value configuration/);
  assert.throws(() => new M({ anyField: { a: 1 } }), /Object properties schema definition missing/);

  const m = new M({ anyRecord: { a: "x" }, anyList: ["a", "b"], anySet: new Set(["c"]) });
  assert.deepEqual(m.anyRecord, { a: "x" });
  assert.deepEqual(Array.from(m.anyList), ["a", "b"]);
  assert.equal(m.anyList.length, 2);
  assert.deepEqual(Array.from(m.anySet), ["c"]);
});

test("Any applies hooks and respects constraints", () => {
  class M extends Base {
    static schema = {
      anyField: {
        type: Any,
        optional: true,
        beforeChecks: (v) => typeof v === "string" ? v.trim() : v,
      },
      tagged: {
        type: Any,
        enum: ["a", 1, true],
      }
    };
  }

  const m = new M({ tagged: "a", anyField: "  hi  " });
  assert.equal(m.anyField, "hi");
  assert.equal(m.tagged, "a");

  m.tagged = 1;
  assert.equal(m.tagged, 1);
  assert.throws(() => { m.tagged = "nope"; }, (err) => {
    assert.ok(err instanceof Error);
    assert.match(err.message, /Invalid value/);
    return true;
  });
  assert.throws(() => new M({ tagged: 2 }), /Invalid value/);
});

test("toPlain unwraps nested Base instances, containers, and dates", () => {
  class Inner extends Base {
    static schema = { name: String };
  }
  class Outer extends Base {
    static schema = {
      inner: { type: Inner, optional: true },
      list: { type: Array, default: [], values: { type: Inner } },
      set: { type: Set, optional: true, values: Number },
      map: { type: Map, optional: true, values: Inner },
      when: { type: Date, optional: true },
    };
  }

  const inner = new Inner({ name: "a" });
  const outer = new Outer({
    inner,
    list: [inner],
    set: new Set([1, 2]),
    map: new Map([["k", inner]]),
    when: new Date(0),
  });

  const plain = outer.toPlain();
  assert.equal(plain instanceof Outer, false);
  assert.equal(plain.inner instanceof Inner, false);
  assert.deepEqual(plain, {
    inner: { name: "a" },
    list: [{ name: "a" }],
    set: [1, 2],
    map: { k: { name: "a" } },
    when: new Date(0),
  });
  assert.deepEqual(JSON.parse(outer.json()), {
    inner: { name: "a" },
    list: [{ name: "a" }],
    set: [1, 2],
    map: { k: { name: "a" } },
    when: new Date(0).toISOString(),
  });
  assert.equal(outer.inner.name, "a", "instance unchanged");
});

test("toPlain handles cycles, errors, and excludes error-tracking fields", () => {
  class Simple extends Base {
    static schema = { name: String, age: { type: Number, min: 0 } };
  }

  const holder = new Simple({ name: "Alice", age: 1 });
  const cyclic = { name: "root" };
  cyclic.self = cyclic;
  const plainCycle = holder.toPlain(cyclic);
  assert.equal(plainCycle.self, plainCycle);

  const err = new ValueError("bad", {}, "name");
  assert.equal(holder.toPlain(err), err);

  const protoPayload = JSON.parse('{"__proto__": 1, "ok": 2}');
  const plainProto = holder.toPlain(protoPayload);
  assert.equal({}.ok, undefined);
  assert.deepEqual(Object.keys(plainProto).sort(), ["__proto__", "ok"]);
  assert.equal(Object.getOwnPropertyDescriptor(plainProto, "__proto__").value, 1);

  const bad = new Simple({ name: "Alice", age: -5 }, { safe: true });
  assert.equal(bad.HAS_ERRORS, true);
  const plainBad = bad.toPlain();
  assert.equal("HAS_ERRORS" in plainBad, false);
  assert.equal("ERRORS" in plainBad, false);
  assert.equal("TRACE_TREE" in plainBad, false);
  assert.equal(bad.TRACE_TREE.age.code, "VALUE_TOO_SMALL");
});

// ==================== ERROR HANDLING ====================

test("plain Error from validation handler becomes ValidationError with path metadata", () => {
  Base.addValidationHandler("throwPlain", (conf, value, path) => {
    if (value === "bad") throw new Error("handler exploded");
  });
  try {
    class U extends Base {
      static schema = { name: String, age: Number };
    }
    assert.throws(() => new U({ name: "bad", age: 1 }), (err) => {
      assert.ok(err instanceof ValidationError);
      assert.equal(err.code, "VALIDATION_FAILED");
      assert.equal(err.message, "handler exploded");
      assert.deepEqual(err.path, ["name"]);
      assert.equal(err.source, "U");
      assert.equal(err.received, "bad");
      return true;
    });
  } finally {
    Base.removeValidationHandler("throwPlain");
  }
});

test("ModelCoreError from handler keeps type and code, and gets path patched", () => {
  Base.addValidationHandler("typedFail", (conf, value, path) => {
    if (value === "bad")
      throw buildError(ValueError, "typed fail", "myHandler", undefined, "good", value, "BAD_VALUE");
  });
  try {
    class U extends Base {
      static schema = { profile: { type: Object, keys: { role: String } } };
    }
    assert.throws(() => new U({ profile: { role: "bad" } }), (err) => {
      assert.ok(err instanceof ValueError);
      assert.equal(err.code, "BAD_VALUE");
      assert.equal(err.source, "myHandler");
      assert.deepEqual(err.path, ["profile", "role"]);
      return true;
    });
  } finally {
    Base.removeValidationHandler("typedFail");
  }
});

test("ModelCoreError with matching path is rethrown unchanged", () => {
  const sentinel = buildError(ValueError, "match", "h", "name", "ok", "bad", "MATCH");
  Base.addValidationHandler("matchingPath", (conf, value) => {
    if (value === "bad") throw sentinel;
  });
  try {
    class U extends Base { static schema = { name: String }; }
    assert.throws(() => new U({ name: "bad" }), (err) => err === sentinel);
  } finally {
    Base.removeValidationHandler("matchingPath");
  }
});

test("validation handlers short-circuit on first error", () => {
  const calls = [];
  Base.addValidationHandler("firstFail", () => { calls.push("first"); throw new Error("stop"); });
  Base.addValidationHandler("neverRuns", () => { calls.push("second"); });
  try {
    class U extends Base { static schema = { name: String }; }
    assert.throws(() => new U({ name: "Alice" }), /stop/);
    assert.deepEqual(calls, ["first"]);
  } finally {
    Base.removeValidationHandler("firstFail");
    Base.removeValidationHandler("neverRuns");
  }
});

test("plain Error from beforeChecks, validate and afterChecks becomes ValidationError", () => {
  class U extends Base {
    static schema = {
      a: { type: String, beforeChecks: () => { throw new Error("before"); } },
      b: { type: String, validate: () => { throw new Error("validate"); } },
      c: { type: String, afterChecks: () => { throw new Error("after"); } },
    };
  }

  const u = new U({ a: "x", b: "x", c: "x" }, { safe: true });
  assert.equal(u.HAS_ERRORS, true);
  assert.equal(u.ERRORS.size, 3);
  for (const [key, message] of [["a", "before"], ["b", "validate"], ["c", "after"]]) {
    const err = u.ERRORS.get(key);
    assert.ok(err instanceof ValidationError);
    assert.equal(err.message, message);
    assert.equal(err.code, "VALIDATION_FAILED");
    assert.deepEqual(err.path, [key]);
    assert.equal(u.TRACE_TREE[key].code, "VALIDATION_FAILED");
  }
});

test("ModelCoreError from hook with missing path is patched to current field", () => {
  class U extends Base {
    static schema = {
      name: { type: String, afterChecks: () => { throw buildError(ValueError, "after fail", "hook", undefined, "ok", "x", "HOOK_FAIL"); } },
    };
  }
  assert.throws(() => new U({ name: "Alice" }), (err) => {
    assert.ok(err instanceof ValueError);
    assert.equal(err.code, "HOOK_FAIL");
    assert.deepEqual(err.path, ["name"]);
    return true;
  });
});

test("safe construction collects handler and hook errors with paths and trace tree", () => {
  Base.addValidationHandler("rejectBad", (conf, value) => {
    if (value === "bad") throw new Error("handler rejected");
  });
  try {
    class U extends Base {
      static schema = {
        name: String,
        age: { type: Number, min: 0 },
        profile: { type: Object, keys: { role: String } },
      };
    }

    const u = new U({ name: "bad", age: -5, profile: { role: "bad" } }, { safe: true });
    assert.equal(u.HAS_ERRORS, true);
    assert.equal(u.ERRORS.size, 3);
    assert.equal(u.ERRORS.get("name").code, "VALIDATION_FAILED");
    assert.equal(u.ERRORS.get("age").code, "VALUE_TOO_SMALL");
    assert.equal(u.ERRORS.get("profile.role").code, "VALIDATION_FAILED");
    assert.deepEqual(u.ERRORS.get("name").path, ["name"]);
    assert.deepEqual(u.ERRORS.get("profile.role").path, ["profile", "role"]);
    assert.equal(u.TRACE_TREE.name.code, "VALIDATION_FAILED");
    assert.equal(u.TRACE_TREE.age.code, "VALUE_TOO_SMALL");
    assert.equal(u.TRACE_TREE.profile.code, "VALIDATION_FAILED");
    assert.equal("HAS_ERRORS" in u.toPlain(), false);
    assert.equal("ERRORS" in u.toPlain(), false);
    assert.equal("TRACE_TREE" in u.toPlain(), false);
  } finally {
    Base.removeValidationHandler("rejectBad");
  }
});

test("update collects errors with safe:true and throws first error otherwise", () => {
  class U extends Base {
    static schema = { name: String, age: { type: Number, min: 0 }, city: String };
  }
  const u = new U({ name: "Alice", age: 10, city: "Rome" });

  u.update({ age: -1, city: 123 }, { safe: true });
  assert.equal(u.HAS_ERRORS, true);
  assert.equal(u.ERRORS.size, 2);
  assert.equal(u.ERRORS.get("age").code, "VALUE_TOO_SMALL");
  assert.equal(u.ERRORS.get("city").code, "INVALID_TYPE");
  assert.equal(u.age, 10);
  assert.equal(u.city, "Rome");
  assert.equal(u.TRACE_TREE.age.code, "VALUE_TOO_SMALL");
  assert.equal(u.TRACE_TREE.city.code, "INVALID_TYPE");

  let thrown;
  try { u.update({ age: -2, city: 456 }); } catch (e) { thrown = e; }
  assert.ok(thrown);
  assert.equal(thrown.code, "VALUE_TOO_SMALL");
  assert.deepEqual(thrown.path, ["age"]);
  assert.equal(thrown, u.ERRORS.get("age"));
});

test("removeError clears individual errors and resets state when last is removed", () => {
  class U extends Base {
    static schema = { name: String, age: { type: Number, min: 0 } };
  }
  const u = new U({ name: "Alice", age: -5 }, { safe: true });
  assert.equal(u.HAS_ERRORS, true);
  u.removeError("unknown");
  assert.equal(u.ERRORS.size, 1);
  u.removeError("age");
  assert.equal("HAS_ERRORS" in u, false);
  assert.equal("ERRORS" in u, false);
  assert.equal("TRACE_TREE" in u, false);
  u.removeError("age");
});

test("successful update after safe failure clears error state", () => {
  class U extends Base {
    static schema = {
      name: String,
      age: { type: Number, min: 0 },
      profile: { type: Object, keys: { role: String } },
    };
  }
  const u = new U({ name: "Alice", age: -5, profile: { role: 123 } }, { safe: true });
  assert.equal(u.HAS_ERRORS, true);
  assert.equal(u.ERRORS.size, 2);

  u.update({ age: 10, profile: { role: "admin" } }, { safe: true });
  assert.equal("HAS_ERRORS" in u, false);
  assert.equal("ERRORS" in u, false);
  assert.equal("TRACE_TREE" in u, false);
  assert.equal(u.age, 10);
  assert.equal(u.profile.role, "admin");
});

test("setError and removeError are usable directly on instances", () => {
  class U extends Base { static schema = { name: String }; }
  const u = new U({ name: "Alice" });
  assert.equal("HAS_ERRORS" in u, false);

  u.setError(buildError(ValueError, "manual", "custom", "name", "ok", "bad", "MANUAL"));
  assert.equal(u.HAS_ERRORS, true);
  assert.equal(u.ERRORS.get("name").code, "MANUAL");

  u.removeError("name");
  assert.equal("HAS_ERRORS" in u, false);
  assert.equal("ERRORS" in u, false);
});

test("direct container mutation clears existing errors via proxy handlers", () => {
  class U extends Base {
    static schema = {
      profile: { type: Object, keys: { role: String } },
      scores: { type: Map, keys: { a: Number } },
    };
  }
  const u = new U({ profile: { role: "admin" }, scores: new Map([["a", 1]]) });

  u.setError(buildError(ValueError, "bad role", "test", "profile.role", "admin", "x", "BAD_ROLE"));
  u.setError(buildError(ValueError, "bad score", "test", "scores.a", 1, "x", "BAD_SCORE"));
  assert.equal(u.ERRORS.size, 2);

  u.profile.role = "viewer";
  assert.equal(u.ERRORS.has("profile.role"), false);
  assert.equal(u.ERRORS.has("scores.a"), true);

  u.scores.set("a", 42);
  assert.equal("HAS_ERRORS" in u, false);
  assert.equal("TRACE_TREE" in u, false);
});

test("json() on safe-parsed instance excludes error-tracking fields", () => {
  class U extends Base {
    static schema = { name: String, age: { type: Number, min: 0 }, tags: { type: Array, default: [], values: String } };
  }
  const u = new U({ name: "Alice", age: -5, tags: ["a"] }, { safe: true });
  assert.deepEqual(JSON.parse(u.json()), { name: "Alice", tags: ["a"] });
});
