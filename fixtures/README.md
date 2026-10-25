# Fixtures

Real-world email templates for comparing Riposte's rendering with a
browser's. All are MIT licensed.

| File | Source |
| --- | --- |
| `postmark-receipt.html`, `postmark-invoice.html`, `postmark-welcome.html` | [ActiveCampaign/postmark-templates](https://github.com/ActiveCampaign/postmark-templates), `templates/basic/*/content.html` |
| `munroe-responsive.html` | [leemunroe/responsive-html-email-template](https://github.com/leemunroe/responsive-html-email-template), `email.html` |
| `cerberus-hybrid.html` | [emailmonday/Cerberus](https://github.com/emailmonday/Cerberus), `cerberus-hybrid.html` |

Raw messages in `eml/`, from the test suites of mail parsers:

| File | Source | License |
| --- | --- | --- |
| `eml/stalwart-newsletter.eml` | [stalwartlabs/mail-parser](https://github.com/stalwartlabs/mail-parser), `resources/sieve/html.eml` | MIT or Apache-2.0 |
| `eml/dovecot-014.eml` | stalwartlabs/mail-parser, `resources/eml/thirdparty/014.eml` (from Dovecot's tests) | MIT |
| `eml/postal-mime-calendar-event.eml` | [postalsys/postal-mime](https://github.com/postalsys/postal-mime), `test/fixtures/calendar-event.eml` | MIT-0 |
| `eml/mailparser-nodemailer.eml` | [nodemailer/mailparser](https://github.com/nodemailer/mailparser), `test/fixtures/nodemailer.eml` | MIT |

The Postmark templates use Mustache. Section tags such as `{{#each}}` were
removed and each `{{variable_name}}` became `Variable Name`.

## Ada's demo (`wild/`, `demo/`)

`riposte --demo` opens Ada Lovelace's present-day inbox, dated 1843. Its emails
come in these kinds:

- **Rewritten real-world mail** (`wild/*.html` without a prefix, plus the
  `receipt-` and `spam-` files). Each keeps the structure and CSS of a
  newsletter, receipt, alert or spam that arrived in a real inbox. Every word
  was replaced with fictional text, and every person, address, number and
  link was replaced or removed. Every company is invented (CodeForge,
  Everything Emporium, Countess Cash, Punchcard Burgers, Gavel & Bid, The
  Quill & Sextant), sender domains end in `.example`, links point to
  `https://example.com/`, and images are empty boxes. Spam keeps its tricks
  but not its content; one draws a picture from CSS gradients, now a brass
  gear. These files contain no text from the originals.
- **Openly licensed templates** (`wild/exemplar-*.html`), rewritten the same way:

  | File | Source | License |
  | --- | --- | --- |
  | `exemplar-cogwheel-hire-receipt.html` | [mailgun/transactional-email-templates](https://github.com/mailgun/transactional-email-templates), `templates/inlined/billing.html` | MIT, © 2014 Mailgun |
  | `exemplar-society-weekly-digest.html`, `exemplar-engine-password-reset.html` | [sendgrid/email-templates](https://github.com/sendgrid/email-templates), `merriweather-templates/` | MIT, © 2018 SendGrid, Inc. |
  | `exemplar-notes-on-engine-announcement.html`, `exemplar-notes-on-engine-promo.html` | [konsav/email-templates](https://github.com/konsav/email-templates), `general.html`, `promotional.html` | MIT, © 2016 Konstantin Savchenko |
  | `exemplar-reading-room-three-notes.html` | [InterNations/antwort](https://github.com/InterNations/antwort), `three-cols-images/build.html` | MIT, © 2012–2013 InterNations GmbH |

- **Email platforms** (`wild/platform-*.html`), written for Riposte in the
  markup each platform produces: Mailchimp (classic and the new builder),
  Klaviyo, Salesforce Marketing Cloud, Braze, Iterable, beehiiv, Ghost, Kit,
  Customer.io, React Email and SendGrid.
- **Mail from people's mail clients** (`mail/client-*.eml`), written for
  Riposte as raw messages with each client's headers, MIME layout and quoting
  markup: Gmail (a nested thread, a forward, a signature with a logo),
  Outlook for Windows (Word HTML in windows-1252) and on the web, Apple Mail,
  iOS Mail, Thunderbird, NeoMutt (format=flowed), a message forwarded as an
  attachment, and a long top-posted chain. Visible sign-offs that name a
  product, like "Sent from my iPhone", are replaced; markers only software
  reads, like `gmail_quote` or `X-Mailer`, are kept.
- **Unusual packaging** (`mail/mime-*.eml`): a DMARC bounce, a Mailman digest,
  PGP/MIME signed and encrypted, S/MIME signed, AMP, iso-8859-1
  quoted-printable format=flowed, a base64 HTML-only message, inline cid:
  images, Google Calendar and Outlook invitations, and assorted attachments.
  The PGP and S/MIME signatures and the encrypted text are random bytes, not
  real keys or signatures.
- **Other languages** (`wild/intl-*.html` and `demo/international.json`):
  Italian, French, Russian, Greek, Hebrew, Korean, Japanese, Simplified
  Chinese, Arabic and Hindi, for right-to-left text, wide characters and
  combining marks. These are not in the demo for now, because terminals
  disagree about how wide some of these characters are.
- **Correspondence** (`demo/correspondence.json`): threads between Ada and
  Babbage, Somerville, De Morgan, Faraday, Dickens and Grace Hopper, written
  in Markdown, with replies, quoting and threading headers.

- **Pictures** (`demo/images/`), drawn for Riposte by
  `scripts/demo-images.ts`: a masthead, product photos, an orrery, a fern
  notebook and so on, for the emails whose `<img>` names one as
  `cid:<file>`. The demo sends each as an inline part of that email.

`demo/wild.json` lists each HTML email's sender, subject, age and folder, and
`demo/mail.json` lists each raw message's age and whether it has been read.
