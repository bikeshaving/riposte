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
come in four kinds:

- **Rewritten real-world mail** (`wild/*.html` without a prefix, plus the
  `receipt-` and `spam-` files). Each keeps the structure and CSS of a
  newsletter, receipt, alert or spam that arrived in a real inbox. Every word
  was replaced with fictional text, and every person, address, number and
  link was replaced or removed. Well-known companies keep their names
  (Amazon, GitHub, Apple Cash), while banks, trading apps, newsletters,
  small local businesses and anything beneath a countess are invented
  (Countess Bank, Punchcard Burgers, Gavel & Bid, The Quill & Sextant), sender domains end in `.example`, links point to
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

- **Other languages** (`wild/intl-*.html` and `demo/international.json`):
  Italian, French, Russian, Greek, Hebrew, Korean, Japanese, Simplified
  Chinese, Arabic and Hindi, for right-to-left text, wide characters and
  combining marks.
- **Correspondence** (`demo/correspondence.json`): threads between Ada and
  Babbage, Somerville, De Morgan, Faraday, Dickens and Grace Hopper, written
  in Markdown, with replies, quoting and threading headers.

`demo/wild.json` lists each rewritten email's sender, subject, age and folder.
