# canIfly

See which of your corporation's and alliance's doctrine fits you can fly in
EVE Online, and what to train for the rest.

Corp and alliance doctrine managers upload fits; each pilot logs in with EVE
SSO and sees, per fit, whether they meet the minimum and recommended skills.

Status: early. Login, admin and the deploy are in place; doctrines and the
skill check are being built.

## Self-hosting

Requires Docker with Compose.

1. Create an application at https://developers.eveonline.com with the scopes
   `esi-skills.read_skills.v1` and `esi-skills.read_skillqueue.v1`, and the
   callback URL `https://<your domain>/auth/callback`.
2. `cp .env.example .env` and fill it in.
3. Behind Traefik (external network `traefik-public`): `./build-traefik.sh`.
   Without Traefik: `docker compose up -d --build`, then open port 8080.

## Licence

AGPL-3.0-or-later. EVE Online and all related materials are the property of
CCP hf.
