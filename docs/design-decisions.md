# Design decisions of data and saving

Behaviour that is intended, even where it may look like a bug. Each entry names the decision, the reason and what
follows from it. The decisions of the text editor are in `client/src/editors/text/DECISIONS.md`.

## Saving

### Whole nodes are saved, conflicts are found by fingerprints

**Decision:** The client sends whole nodes (all properties). The server compares a fingerprint of each changed or
deleted node with the one the client read; if the node changed in the meantime, the save is refused with 409. There
are no locks.

**Why:** Without a check, the last save silently overwrites changes made in between (e.g. properties edited in another
view while the text is open).

**Consequence:** The second person has to reload and redo their edit. Created nodes need no fingerprint.

**Rejected for now:** Partial payloads (only changed properties). They wouldn't make the validation simpler, since it
checks the stored result, and they wouldn't replace the conflict check.

### Labels, classifier and annotation shape never change on update

**Decision:** An update that would change a node's labels or classifier, or an annotation's shape, is refused (409).

**Why:** The labels decide how a node is read; changing them by a normal save would turn it into another kind of
node. Such changes need a data migration.

### An annotation's `type` is derived from its shape

**Decision:** The server stores an annotation's `type` from the shape (`shapeRef`) the client sends, and ignores a
`type` in the payload.

**Why:** The values are converted by the shape, so a different `type` would store values that don't match it.

**Consequence:** Imports and scripts that write annotations through the API must send the right `shapeRef`.

### The config decides which properties are saved

**Decision:** On save, properties the config doesn't declare for the node or annotation type are dropped. Single
property updates (PATCH) only change the given property.

**Why:** The config is the source of truth for the data; old or misspelled properties are cleaned up on the next save.

### Values are converted by the model

**Decision:** Values are stored by the type of their attribute:

- Integers are stored as Neo4j integers; a value that isn't a whole number is refused.
- A missing value is never filled in (no `0` for a required Integer), so the validation reports it; empty list items are dropped.
- Dates and date-times are stored as strings (`YYYY-MM-DD`, RFC 3339), not as Neo4j temporal values.
- Values of `Object` attributes are stored as JSON strings and parsed by their attribute type when read.
- Empty values are `null` (no property), never `""`.

**Consequence:** Date-times keep their stored fraction and offset when edited; new values are UTC (`.000Z`).

### Integers are JavaScript numbers

**Decision:** Integers are read as JavaScript numbers (`disableLosslessIntegers`). Values beyond ±2^53
(9,007,199,254,740,991) are not supported: they are rounded when read and written back rounded.

**Why:** No stored data needs such values. Lossless integers would change every read, every JSON response and every
number input in the client.

### Writes are validated and rejected on errors

**Decision:** Every save is validated against the model in the same transaction. A save with errors is rolled back
(400, the findings as `issues`); warnings are logged and returned with the saved write. Only the touched nodes and
their relations are checked.

**Why:** The database only holds data that matches the model, whatever client writes it.

**Consequence:** A node that already breaks the model can only be saved again once it is fixed.

### Hierarchy rules

**Decision:**

- A collection can't be placed inside itself or one of its own parts (409).
- Deleting a collection in the hierarchy view deletes its descendants, but keeps those that have another parent.
- Deleting a node through the generic write endpoint (`/elements`) doesn't delete its descendants.

**Why:** A descendant with a second parent still belongs somewhere. The generic endpoint only does what the request
says.

### Deleting referenced texts and entities is allowed

**Decision:** A text or entity that other nodes refer to can be deleted, even if the reference is required.

**Consequence:** The referring nodes lose their reference; the validation reports them on their next save.

**Rejected for now:** Showing the referring nodes in the delete dialog.

## Database

### uuid constraints live only in the compose setup

**Decision:** The uniqueness constraints on `uuid` are created by the Neo4j container (`apoc.initializer` in
`compose.yml`), per base label. The server neither creates them nor checks for duplicate uuids when saving.

**Why:** Duplicates can only come from imports, and checking on every save isn't worth it.

**Consequence:** A database restored outside the compose setup needs the constraints created by hand. A uuid used by
nodes of two base labels isn't caught.

### Identifiers that aren't UUIDs are accepted

**Decision:** Identifiers of imported data that aren't UUIDs (already used in publications and links) are valid in
every validation (`LEGACY_IDENTIFIERS` profile). New nodes always get UUIDs.

## Configuration

### Some model changes need a data migration

**Decision:** The configurator marks changes that affect stored data: renamed or removed elements and attributes,
changed types or lineages, removed carriers.

**Why:** Stored data refers to the model by name (labels, `type`, relationship types, property names), so these
changes leave the data behind.
