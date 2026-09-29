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

Still needed: real newsletters and receipts as sent. No openly licensed
collection of modern ones was found.
