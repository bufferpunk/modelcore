import { Base, type FieldConfig, type SchemaDefinition, Union, Any, AnyPlus, ValueError, buildError, type Infer } from "../index.ts";

class Email extends String {
  /**
   * Using custom classes allows you to add your own validation logic and parsing in the constructor, 
   * while still getting type inference and hints when you use it in your schema. 
   * You can also use beforeChecks and afterChecks hooks for additional parsing and validation
   * if you don't want to create a custom class for some reason.
   * 
   * You can develop your own library of custom types like this and reuse them across your schemas.
   * That is the best practise that keeps your code clean, predictable and maintainable.
   */
  constructor(email: string) {
    if (!/^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z]{2,})+$/.test(email))
      throw new Error("Invalid email");
    super(email.trim().toLowerCase());
  }
}

class User extends Base {
  static version = 1;
  static immutable = false;

  /**
   * A field is considered optional if it has `optional: true`, `required: false`, or a default value, otherwise it's required.
   */
  static schema = {
    joinedOn: { type: Date, default: () => new Date(), optional: true },
    name: {
      type: String,
      max: 80,
      min: 5,
      required: true,
      regex: /^[a-zA-Z\s]+$/, // demonstating how to add a custom validation handler / middleware.
      beforeChecks: (value: any) => typeof value === "string" ? value.trim() : value,
      afterChecks: (value: any) => value.replace(/\s+/g, " ")
    },
    nickname: String, // Shorthand syntax also works, it's equivalent to `nickname: { type: String }`. Best if you're coming from a Mongoose background and want to keep using that style for simple fields.
    channel: {
      type: Map,
      keys: {
        name: { type: String, max: 5, enum: ["phone", "email"] },
        email: { type: Email, max: 35, min: 5, optional: true },
        phone: { type: String, max: 15, min: 5, optional: true },
        subscribers: {
          type: Array,
          optional: true,
          default: [],
          values: {
            type: Object,
            keys: { // You can continue nesting as deep as you want.
              name: { type: String, max: 50, min: 2 },
              email: { type: Email, max: 50, min: 5, optional: true }
            }
          }
        }
      },
      validate: (value: Record<string, any>) => {
        if (!value.get(value.get("name"))) throw new Error(`Missing channel value for ${value.get("name")}`);
      }
    },
    language: {
      type: String,
      max: 20,
      min: 5,
      optional: true,
      default: "english",
      enum: ["english", "spanish", "portuguese"],
      gibberish: "adkfasdfbaisdfb", // You can add any custom properties you want to the field config, for your own use.
      beforeChecks: (value: any) => typeof value === "string" ? value.toLowerCase().trim() : value,
      afterChecks: (value: any) => value.charAt(0).toUpperCase() + value.slice(1)
    },
    confirmed: { type: Boolean, optional: true, immutable: true },
    cars: {
      type: Array,
      optional: true,
      default: [],
      values: {
        type: Object,
        keys: {
          make: String,
          model: String,
          year: { type: Number, optional: true },
          plate_number: { type: String, max: 20, min: 3 },
          color: {
            type: String,
            max: 10,
            min: 3,
            enum: ["blue", "red", "black", "white", "silver"],
            beforeChecks: (value: any) => typeof value === "string" ? value.toLowerCase().trim() : value,
            afterChecks: (value: any) => value.charAt(0).toUpperCase() + value.slice(1)
          },
          img_url: { type: String, max: 200, min: 5, optional: true }
        }
      }
    },
    f: Union(String, Number),
    achievements: {
      type: Set,
      optional: true,
      default: new Set(),
      values: { type: Object, keys: { name: String, date: { type: Date } } }
    },
    anyField: { type: Any.prioritize(Date), optional: true, default: null }, // Any type is a special type that allows any value, but still allows you to use beforeChecks and afterChecks hooks for parsing and validation.
    anotherAnyField: { type: Any, optional: true, default: null, values: String },
    anyPlusField: { type: AnyPlus(Email).prioritize(Email), optional: true, default: null }
    // AnyPlus is a function that allows you to add your custom classes to the list of types that Any can accept.
    // You can also prioritize your custom classes over the built-in types, so that they will be validated / coerced first.
  } as const satisfies SchemaDefinition;
}


// ========= CUSTOM VALIDATION HANDLERS =========

function validateRegex (conf: FieldConfig, value: any, path: string)  {
  // Custom regex handler. It will be available for all models that extend Base, and will be called at validation time.
  if (conf.regex && typeof value === "string") {
    if (!conf.regex.test(value))
      throw buildError(ValueError, `Value does not match regex ${conf.regex}`, validateRegex, path, conf.regex.toString(), value, "INVALID_REGEX");
  }
}

// The add a global handler, available on all models.
Base.addValidationHandler("regexValidator", validateRegex); // Middleware / Custom handlers for additional validation logic. You can add as many as you want, and they will be called in the order they were added.

// Or you can add a handler that works on one specific model.
User.addValidationHandler("regexValidator", validateRegex);


// ========= INSTANTIATION =========

// use this `createFrom` factory method to get proper type inference and parsing on input
// If you don't care about type inference and type hints, you can also use the constructor directly: `new User(obj)`
const user = User.createFrom({
  name: "   John    Doe   ",
  nickname: "Johnny",
  channel: new Map(Object.entries({
    name: "email",
    email: new Email("john@example.com"),
    subscribers: [
      { name: "Alice", email: new Email("alice@example.com") },
      { name: "Bob", email: new Email("bob@example.com") }
    ]
  })),
  cars: [
    { make: "Toyota", model: "Camry", year: 2020, plate_number: "ABC123", color: "blue" },
    { make: "Honda", model: "Civic", plate_number: "XYZ789", color: "red" }
  ],
  f: "This can be a string or a number",
  achievements: new Set([{ name: "Star Gazer", date: new Date() }]),
  anyField: 42,
  anotherAnyField: { some: "value" },
  // when an `Any` type field expects to receive inputs like:
  // { some: "value" }
  // you need to provide a `values` config for that field, so that the values can be validated and parsed as well.
  // just like you would do for an Array, Set, Map or Object field.
  // Otherwise, ModelCore will throw an error when it sees that the value is an object,
  // with no schema to validate against.
  // This is because `Any` type fields are not allowed to have nested objects or arrays,
  // unless you explicitly provide a `values` config for them.
  // In this example, we expected the values to be strings, so we provided `values: String` in the config.
  anyPlusField: new Email("john@example.com")
});

// You can also use type inference like below:
//
// const user: Infer<typeof User> & User = new User({...}) as any;
//
// For me, this looks ugly. I prefer the factory functions instead. But your can use whichever.
//
// Even though this works, type hints and inference will only work after object definition / instantiation
// unlike the factory methods that keep you safe even during definition and after. So, beware.

user.cars![0].model = "Corolla"; // Works! Model is mutable.

// Fails! Year is immutable.
try { user.cars![0].year = 2021; } catch (error) { console.error(`Error updating user: ${(error as Error).message}`); }

// Fails! Index 0 can not be manually overwritten. use unshift, push, splice etc to change the array instead.
// Typescript will not even compile this file, as the assignment below is incompatible with type hints from modelcore.
// try { user.cars![0] = "Not a car"; } catch (error) { console.error(`Error updating user: ${(error as Error).message}`); }

user.cars!.push({ make: "Ford", model: "Mustang", year: 2019, plate_number: "MUS456", color: "black" });
user.achievements!.add({ name: "Speed Demon", date: new Date() });
user.channel.set("name", "phone");
user.channel.set( "phone", "555-1234" );

console.log(user); // Successfully created user with parsed and validated data.

// You can remove a handler if you no longer need it.
User.removeValidationHandler("regexValidator")

/*
This example shows:
- beforeChecks / afterChecks hooks
- enum validation
- keys / values for nested objects and arrays
- immutable field configuration
- automatic version assignment
- custom validation handlers
- custom classes for type inference and validation
*/
