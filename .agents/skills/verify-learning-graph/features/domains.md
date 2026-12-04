# Domains

The `Domain` select in the header shows one Domain's members in the graph. Choosing a Domain there runs Tidy once its nodes are drawn: the nodes are saved in rings around the Domain's center and the graph fits them in view.

## Sub-features

- Switching Domain from the `Domain` select tidies the graph around the Domain's center. Choosing `All nodes` does not tidy.
- A switch made in the `Prerequisites` view tidies when the user returns to `My edges`.

## How to get to it (user POV)

Pick a Domain in the `Domain` select at the top left of the header. The select appears once at least one Domain exists.

## Driving it with Playwright

Journey: `journeys/domains.mjs`. The journey arranges its precondition through the API: two Domains (`Qzxv Alpha`, `Qzxv Beta`) created with `POST /api/domains`, members added with `PUT /api/domains/:id/members/:nodeId`, and Beta's nodes stored far from Alpha's. It then switches the select to Alpha and to Beta, checks that every Beta node's box is inside `.react-flow`, and reads `GET /api/graph` to check that the Beta nodes' stored positions changed.

## Gotchas

- Locate the select with `header select`. `getByLabel('Domain')` also matches the `Manage domains` button, and `getByRole('combobox')` also matches `Search Wikipedia`.
- Each option's label includes the member count, for example `Qzxv Beta (5)`.
- Each fixture run needs a fresh database, because `POST /api/domains` refuses a node that is already a Domain's center.
