# Architecture Decision Records

Create from `spec/_templates/adr.md` as `spec/decisions/ADR-NNN-slug.md`. Claim the number by adding a row here and pushing it to main before writing the ADR. Status: `proposed` -> `accepted` -> `superseded`.

| ID | Decision | Status | File |
|---|---|---|---|
| ADR-001 | IaC tool: Terraform (vs AWS CDK) | proposed | ADR-001-iac-tool.md |
| ADR-002 | Go HTTP approach: Lambda Web Adapter + net/http vs aws-lambda-go | proposed | ADR-002-go-http-approach.md |
| ADR-003 | Expo map library on web: Leaflet + OSM (vs Google Maps, MapLibre) | proposed | ADR-003-expo-map-library.md |
| ADR-004 | Geo query strategy in DynamoDB: geohash cells vs single date-sorted partition | accepted | ADR-004-geo-query-strategy.md |
| ADR-005 | Creator approval flow (request + admin approval vs self-service) | accepted | ADR-005-creator-approval-flow.md |
| ADR-006 | Custom domain (Route 53 + ACM in us-east-1) vs CloudFront default domain | proposed | ADR-006-custom-domain.md |
| ADR-007 | Auth client library for Hosted UI + PKCE: expo-auth-session (vs oidc-client-ts, Amplify Auth) | proposed | ADR-007-auth-client-library.md |
| ADR-008 | Image cleanup: Lambda may `s3:DeleteObject` on `images/*` (feature 007) | proposed | ADR-008-image-cleanup-delete-permission.md |
