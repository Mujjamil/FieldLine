// Integration checks run the same migrations, seed and API in a fresh schema.
export async function configureSchema(client) {
  const schema = process.env.FIELDLINE_TEST_SCHEMA;
  if (schema) {
    if (!/^verify_[0-9a-f]{32}$/.test(schema))
      throw Error("Invalid test schema");
    await client.query("SET search_path TO " + schema + ", public");
  }
}
