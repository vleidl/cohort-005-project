# Coding standards

## Fail with a thrown response, not a return value

A loader or an action that cannot continue throws. It does not return an
error shape for the component to unpack.

```ts
if (!course) throw data("Course not found", { status: 404 });
```

The route then has one success path. A returned error shape gives every
component a second path to forget about.

## Parse untrusted input with a schema

Form data, search parameters and request bodies get a zod schema before the
values reach any query. Do not read `formData.get("x") as string`. The cast
is a lie the type checker believes. Parse once, at the boundary; after that
the value has a type and you do not check it again.

## Never trust a number that came from a form

`Number("")` is `0`, and `0` is a valid id in most schemas. An empty
`lessonId` once opened lesson 0 for every Student.

## Check permission in the action, not only the loader

A loader guard does not protect an action. They are separate requests. For a
week anybody who was signed in could approve a refund by posting to
`/admin/refunds`.

## Let the code explain itself

Name and extract until a comment is unnecessary. A comment earns its place
only for a _why_ the code cannot express: a constraint, a decision, a link to
the ADR behind it. A comment that restates _what_ the code does goes stale the
first time the code changes.

## A route does not query data a module owns

Once a module owns a feature's data, the route asks the module for it and
does not import `~/db` or `drizzle-orm` itself. The instructor analytics
route gets everything from `instructorAnalytics`. A query in the loader
splits the feature's rules across two files, and the module's tests stop
covering what the page shows.

`npm run lint:boundaries` enforces this only for some modules, so follow it
where it is silent. See [app/modules/README.md](./app/modules/README.md).

## Arrange tests through the module under test

Test setup calls the module's own functions. When the function you need does
not exist, add it to the module rather than inserting rows directly, so a
change to how the module stores its data leaves its tests alone.

## Keep the fixture close to the test

A shared fixture that every test bends is worse than a little duplication.

## Wrap related writes in a transaction

Two writes that must both land, or neither, go in a transaction. If the second
one fails and the first stayed, you have invented a state nothing knows how to
read. (The refund bug: the refund was approved, the Enrollment was never
ended, and the Student kept the course.)

## Do not read from the database in a loop

One query in a loop is N+1 queries. Use a join, or one query with an `IN`. We
got bitten by this in the notes loader: one query per lesson, forty lessons
per course.

## Paginate anything that can grow

A query with no limit is fine on a seeded database and fatal on a real one.
If the row count is a function of how long the product has been alive, add a
limit. The instructor's students page timed out on the first big course.

## Timestamps are stored as ISO strings in UTC

A local time in a column is a bug waiting for somebody in another country. The
refund window closed a day early for Students in Sydney before this.

## Inject the clock

Code in `app/lib` and `app/modules` takes the time as an argument rather than
calling `Date.now()`, so it can be tested at a fixed moment. The refund window
tests failed every night at midnight until we did this. Routes read the clock
and pass it in.

## Enumerations live in the schema file

A status string that the code compares against is an enum in `app/db/schema.ts`,
not a literal repeated in six places. Refund status was `"pending"` in four
files and `"Pending"` in one.

## Migrations are forward-only

Never edit a migration that has been applied. Write another one.
