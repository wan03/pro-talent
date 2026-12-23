# Security

If you find a security problem, please report it privately: on GitHub, open this repository's **Security** tab and
choose **Report a vulnerability**. Please don't open a public issue for it.

Say what you found, how to reproduce it, and what it lets someone do. We'll answer within a few days.

The live site's secrets (payment, email and sign-in keys) are never in this repository: they are Cloudflare
secrets. The demo build, with its demo people and demo sign-in, is for the test site only, and the production
build is checked to contain none of it (`npm run check:prod`).
