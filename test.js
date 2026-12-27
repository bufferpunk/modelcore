const { Base } = await import("./index.js");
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

const user = new User({ name: "John" });

try {
  user.update({ profile: { role: "admin" } }, { safe: true });
  console.log(user)
} catch (e) {
  console.log(e);
  // console.log(user)
}
