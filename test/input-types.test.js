import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/*
 * Compile-time checks for the types of create()/createFrom() and of the returned instance.
 * The fixture is type-checked with the compiler; a line marked @ts-expect-error that no longer
 * errors is reported too (TS2578), so every expectation below is enforced both ways.
 */

const indexPath = fileURLToPath(new URL("../index.ts", import.meta.url));

const fixture = `
import { Base, type SchemaDefinition, type Infer, type InferInput } from ${JSON.stringify(indexPath)};

class Money {
  readonly cents: number;
  constructor(cents: number) {
    this.cents = Math.round(cents);
  }
}

// Same schema as the README quick start.
class User extends Base {
  static override schema = {
    name: { type: String, min: 2, max: 80 },
    role: { type: String, enum: ["admin", "editor", "viewer"], default: "viewer" },
    confirmed: { type: Boolean, optional: true, default: false },
    nickname: { type: String, optional: true },
  } as const satisfies SchemaDefinition;
}

// A field with a default may be omitted, as at runtime.
const user = User.create({ name: "Ana Silva" });
User.createFrom({ name: "Ana Silva" });

// A field with a default is always set on the instance; optional fields without one are not.
const role: string = user.role;
const confirmed: boolean = user.confirmed;
const nickname: string | undefined = user.nickname;
// @ts-expect-error nickname has no default, so it can be undefined
const nicknameStrict: string = user.nickname;

// @ts-expect-error name has no default and stays required
User.create({ role: "admin" });

class Event extends Base {
  static override schema = {
    at: { type: Date, coerce: true },
    seats: { type: Number, coerce: true, optional: true },
    label: { type: String, coerce: true, optional: true },
    plain: { type: Date, optional: true },
    price: { type: Money, coerce: true, optional: true },
    strictPrice: { type: Money, optional: true },
    reminders: { type: Array, values: { type: Date, coerce: true }, optional: true },
    venue: {
      type: Object,
      optional: true,
      keys: {
        city: { type: String },
        country: { type: String, default: "RW" },
      },
    },
    note: { type: String, default: null },
  } as const satisfies SchemaDefinition;
}

// coerce: true accepts what the runtime converts.
const event = Event.create({ at: "2026-12-04T10:00:00Z", seats: "12", price: 1999, reminders: [1767225600000], note: "x" });
const at: Date = event.at;
const seats: number | undefined = event.seats;
const price: Money | undefined = event.price;
Event.create({ at: new Date(), note: "x" });

// @ts-expect-error without coerce, a Date field still needs a Date
Event.create({ at: new Date(), plain: "2026-12-04", note: "x" });
// @ts-expect-error String coercion is not widened: it would accept anything
Event.create({ at: new Date(), label: 5, note: "x" });
// @ts-expect-error without coerce, a custom class field still needs an instance
Event.create({ at: new Date(), strictPrice: 1999, note: "x" });

// Nested defaults follow the same rules.
const venue = Event.create({ at: new Date(), venue: { city: "Kigali" }, note: "x" }).venue;
const country: string | undefined = venue && venue.country.toUpperCase();

// @ts-expect-error a null default is never applied, so the field stays required
Event.create({ at: new Date() });

type UserInput = InferInput<typeof User>;
const input: UserInput = { name: "Ana Silva" };
type UserShape = Infer<typeof User>;
const shape: UserShape = { name: "Ana Silva", role: "viewer", confirmed: false };

void [role, confirmed, nickname, nicknameStrict, at, seats, price, country, input, shape];
`;

test("create() input and instance types follow defaults and coerce", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modelcore-types-"));
  try {
    const file = path.join(dir, "fixture.ts");
    fs.writeFileSync(file, fixture);
    const program = ts.createProgram([file], {
      strict: true,
      noEmit: true,
      noImplicitOverride: true,
      noUncheckedIndexedAccess: true,
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ES2020,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true,
      skipLibCheck: true,
    });
    const errors = ts.getPreEmitDiagnostics(program).map((d) => {
      const where = d.file && d.start !== undefined ? `${path.basename(d.file.fileName)}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1} ` : "";
      return where + ts.flattenDiagnosticMessageText(d.messageText, "\n");
    });
    assert.deepEqual(errors, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the inputs accepted above are accepted at runtime, and the rejected ones throw", async () => {
  const { Base, RequiredError, TypeValidationError } = await import("../index.ts");

  class Money {
    constructor(cents) { this.cents = Math.round(cents); }
  }
  class User extends Base {
    static schema = {
      name: { type: String, min: 2, max: 80 },
      role: { type: String, enum: ["admin", "editor", "viewer"], default: "viewer" },
      confirmed: { type: Boolean, optional: true, default: false },
    };
  }
  class Event extends Base {
    static schema = {
      at: { type: Date, coerce: true },
      seats: { type: Number, coerce: true, optional: true },
      plain: { type: Date, optional: true },
      price: { type: Money, coerce: true, optional: true },
      strictPrice: { type: Money, optional: true },
      reminders: { type: Array, values: { type: Date, coerce: true }, optional: true },
      venue: { type: Object, optional: true, keys: { city: { type: String }, country: { type: String, default: "RW" } } },
      note: { type: String, default: null },
    };
  }

  const user = User.create({ name: "Ana Silva" });
  assert.equal(user.role, "viewer");
  assert.equal(user.confirmed, false);

  const event = Event.create({
    at: "2026-12-04T10:00:00Z", seats: "12", price: 1999, reminders: [1767225600000],
    venue: { city: "Kigali" }, note: "x",
  });
  assert.ok(event.at instanceof Date);
  assert.equal(event.seats, 12);
  assert.ok(event.price instanceof Money);
  assert.equal(event.price.cents, 1999);
  assert.ok(event.reminders[0] instanceof Date);
  assert.equal(event.venue.country, "RW");

  assert.throws(() => Event.create({ at: new Date(), plain: "2026-12-04", note: "x" }), TypeValidationError);
  assert.throws(() => Event.create({ at: new Date(), strictPrice: 1999, note: "x" }), TypeValidationError);
  assert.throws(() => Event.create({ at: new Date() }), RequiredError);
});
