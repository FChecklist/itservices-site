#!/usr/bin/env python3
"""Builds the website of "IT Services by Rajat Agarwal" into ./dist (plain HTML + CSS, no scripts, no cookies).
This is a payment-collection site. It carries the pages Razorpay asks for: About, Contact, Terms and Conditions, Privacy Policy,
Cancellation and Refund Policy, Shipping Policy. The site is generic: it names no product or project and shows no price. Run: python build.py   (SITE_URL=https://... python build.py also sets canonical links and a sitemap)."""
import os, sys, shutil, html, json

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "tools"))
import ufooter  # the one footer block every Corporate Games / IT Services website uses (copy of games-ops/footer/ufooter.py)
SITE_URL = os.environ.get("SITE_URL", "https://itservices-rajat-agarwal.pages.dev").rstrip("/")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dist")
CO = "IT Services by Rajat Agarwal"
OWNER = "Rajat Agarwal"
PHONE_TXT, PHONE_TEL = "(+91) 96503 97480", "+919650397480"
EMAIL = "rajatsiroffice@gmail.com"
# The 139 mark (owner rulings 27 Nov and 2 Dec 2026): Hindi numerals in Devanagari, first element of every page body. Its CSS is .mark139 in site.css.
MARK139 = '<div class="mark139 notranslate" lang="hi" translate="no" aria-hidden="true"><span>१३९</span></div>'
WHERE = "India"  # owner ruling 2 Dec 2026: no seller address is published anywhere; the only place named is the country
EFFECTIVE = "9 October 2026"
e = html.escape

LD = '<script type="application/ld+json">' + json.dumps([
    {"@context": "https://schema.org", "@type": "Organization", "name": CO, "url": SITE_URL + "/", "logo": SITE_URL + "/logo.svg", "email": EMAIL, "telephone": PHONE_TXT,
     "address": {"@type": "PostalAddress", "addressCountry": "IN"},
     "contactPoint": {"@type": "ContactPoint", "telephone": PHONE_TEL, "email": EMAIL, "contactType": "customer support", "areaServed": "IN", "availableLanguage": ["en", "hi"]}},
    {"@context": "https://schema.org", "@type": "WebSite", "name": CO, "url": SITE_URL + "/"},
], ensure_ascii=False, separators=(",", ":")) + '</script>'

NAV = [("/#what", "What is offered"), ("/about/", "About"), ("/paytest/", "Test a payment"), ("/contact/", "Contact")]
MAIL = lambda subj: f"mailto:{EMAIL}?subject={subj.replace(' ', '%20')}"

LOGO = open(os.path.join(HERE, "static", "favicon.svg"), encoding="utf-8").read()

def head(title, desc, path, robots="index, follow"):
    canon = f'<link rel="canonical" href="{SITE_URL}{path}">'
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title><meta name="description" content="{e(desc)}">
<meta name="theme-color" content="#0E7C6E"><meta name="robots" content="{robots}">
<meta property="og:title" content="{e(title)}"><meta property="og:description" content="{e(desc)}"><meta property="og:type" content="website"><meta property="og:site_name" content="{CO}"><meta property="og:url" content="{SITE_URL}{path}"><meta property="og:locale" content="en_IN"><meta property="og:image" content="{SITE_URL}/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="{CO}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="{e(title)}"><meta name="twitter:description" content="{e(desc)}"><meta name="twitter:image" content="{SITE_URL}/og.png">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest">{canon}
<link rel="preload" href="/fonts/dm-serif-display-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site.css">{LD if path == "/" else ""}</head><body>{MARK139}
<a class="skip" href="#main">Skip to content</a>
<nav class="top" aria-label="Main"><div class="wrap in">
<a class="brand" href="/"><img src="/logo.svg" width="30" height="30" alt=""><span>{CO}<small>Software &amp; IT services</small></span></a>
<div class="links">{"".join(f'<a href="{h}">{t}</a>' for h, t in NAV)}</div>
<a class="pill" href="/contact/">Contact</a></div></nav>
'''

def foot():
    return ufooter.render("ITS") + '\n<script src="/pwa.js" defer></script>\n</body></html>'

def doc(title, desc, path, version_line, short, inner):
    return head(f"{title} · {CO}", desc, path) + f'''<main id="main"><article class="doc"><h1>{title}</h1>
<p class="ver">{version_line}</p><p class="intro">{short}</p>
{inner}
<h2>About the business</h2><p>{CO}, the trade name of {OWNER}, an individual (sole proprietor) in India. Based in {e(WHERE)}. Contact: <a href="mailto:{EMAIL}">{EMAIL}</a>, <a href="tel:{PHONE_TEL}">{PHONE_TXT}</a>.</p>
</article></main>''' + foot()

PAGES = {}
TERMS_LINK = 'Read together with the <a href="/terms/">Terms and Conditions</a>.'

# ---------------------------------------------------------------- home (redesigned 22 Oct 2026: fewer words, more impact)
PAGES["index.html"] = head(f"{CO}: 30 years of end-to-end software, now with AI", f"{OWNER}: 30 years designing end-to-end software solutions, and adding AI to the software you already run. Based in India.", "/") + f'''<main id="main">
<div class="hero2"><section class="wrap hero2in" aria-labelledby="h1"><div class="hero2txt">
<div class="eyebrow lt">IT Services by Rajat Agarwal</div>
<h1 id="h1">30 years building software that runs businesses.</h1>
<p class="big">End to end, from idea to live. And now: <b>AI inside the software you already have.</b></p>
<div class="cta"><a class="pill saf" href="{MAIL("Enquiry")}">Talk to Rajat</a><a class="pill ghost" href="/about/">About</a></div></div>
<div class="hero2pic"><div class="glow" aria-hidden="true"></div><img src="/rajat.webp" width="480" height="573" alt="Rajat Agarwal" fetchpriority="high"></div></section></div>

<div class="stats"><div class="wrap in"><div><b>30</b><span>years of experience</span></div><div><b>End to end</b><span>design, build, run</span></div><div><b>AI</b><span>added to existing software</span></div><div><b>India</b><span>built and supported here</span></div></div></div>

<section class="s wrap" id="what" aria-labelledby="what-h"><div class="eyebrow">What is offered</div><h2 id="what-h">Three things, done properly.</h2>
<div class="grid three">
<div class="cell"><div class="ic" aria-hidden="true">&#9654;</div><h3>End-to-end solutions</h3><p>Design, build, launch, support. One person accountable from first idea to live system.</p></div>
<div class="cell"><div class="ic" aria-hidden="true">&#10022;</div><h3>AI in your existing software</h3><p>No rebuild. AI is added to what you run today: faster answers, less manual work.</p></div>
<div class="cell"><div class="ic" aria-hidden="true">&#9881;</div><h3>Custom software</h3><p>Built to your problem. Scope and price agreed in writing first.</p></div>
</div></section>

<section class="s steps" aria-labelledby="how-h"><div class="wrap"><div class="eyebrow">How it works</div><h2 id="how-h">Simple. Clear. Accountable.</h2>
<ol class="flow"><li><b>Listen</b><span>Your problem, in your words.</span></li><li><b>Design</b><span>A clear plan and a fixed price.</span></li><li><b>Build</b><span>Working software, shown early.</span></li><li><b>Run</b><span>Support that stays with you.</span></li></ol></div></section>

<section class="s alt" id="contact" aria-labelledby="ct-h"><div class="wrap"><div class="eyebrow">Contact</div><h2 id="ct-h">Get in touch.</h2>
<div class="cta" style="margin-top:22px"><a class="pill solid" href="tel:{PHONE_TEL}">{PHONE_TXT}</a><a class="pill" href="mailto:{EMAIL}">{EMAIL}</a></div>
<dl class="facts"><div><dt>Business</dt><dd>{CO}<br>Sole proprietorship of {OWNER}</dd></div><div><dt>Based in</dt><dd>{e(WHERE)}</dd></div>
<div><dt>Grievance Officer</dt><dd>{OWNER}<br><a href="mailto:{EMAIL}?subject=Grievance">{EMAIL}</a> (subject: Grievance)</dd></div></dl></div></section>
</main>''' + foot()

# ---------------------------------------------------------------- about
PAGES["about/index.html"] = doc("About", f"About {CO}: software and IT services from India.", "/about/", f"Version 1.0 · Effective {EFFECTIVE}",
  f"{CO} is the trade name of {OWNER}, an individual in India. 30 years of designing end-to-end software solutions, and adding AI to existing software.",
  f'''<p class="aboutpic"><img src="/rajat-small.webp" width="240" height="287" alt="Rajat Agarwal" loading="lazy"></p><h2>What is offered</h2><p>{CO} builds and runs software for businesses and provides IT services. Some services are online software that you set up yourself and pay for online. Custom software is also built to order, to a scope and price agreed in writing.</p>
<h2>How the work is done</h2><ul><li><b>Price first.</b> You see the price before you pay, on the payment page or in your written quotation.</li><li><b>Plain policies.</b> <a href="/refund/">Cancellation and refunds</a>, <a href="/shipping/">delivery</a> and <a href="/privacy/">privacy</a> are written in plain words.</li><li><b>A record of every payment.</b> You get an invoice by e-mail for every payment.</li></ul>
<h2>The business</h2><table><tbody><tr><th>Name</th><td>{CO}</td></tr><tr><th>Type</th><td>Sole proprietorship of an individual, {OWNER}, India</td></tr><tr><th>GST</th><td>Not registered. GST is not charged on the prices.</td></tr><tr><th>Based in</th><td>{e(WHERE)}</td></tr><tr><th>Phone</th><td><a href="tel:{PHONE_TEL}">{PHONE_TXT}</a></td></tr><tr><th>Email</th><td><a href="mailto:{EMAIL}">{EMAIL}</a></td></tr><tr><th>Grievance Officer</th><td>{OWNER}</td></tr></tbody></table>
<h2>Get in touch</h2><p>Write to <a href="mailto:{EMAIL}?subject=Enquiry">{EMAIL}</a> or call <a href="tel:{PHONE_TEL}">{PHONE_TXT}</a>.</p>''')

# ---------------------------------------------------------------- contact
PAGES["contact/index.html"] = doc("Contact", f"How to reach {CO}: phone, email and Grievance Officer.", "/contact/", f"Version 1.0 · Effective {EFFECTIVE}",
  f'Write to <a href="mailto:{EMAIL}">{EMAIL}</a> or call <a href="tel:{PHONE_TEL}">{PHONE_TXT}</a>. Put the subject that fits at the start of the subject line so the right message is seen first.',
  f'''<h2>1. Email and phone</h2><table><thead><tr><th>Subject</th><th>Use it for</th></tr></thead><tbody>
<tr><td>Enquiry</td><td>Questions about the services, quotes for custom software, meetings</td></tr>
<tr><td>Billing</td><td>Invoices, payments, receipts, credit and a wrong or double charge (see the <a href="/refund/">Cancellation and Refund Policy</a>)</td></tr>
<tr><td>Support</td><td>A problem with a service or with something delivered</td></tr>
<tr><td>Grievance</td><td>A complaint about how personal data was handled</td></tr>
<tr><td>Data request</td><td>To see, correct or delete your personal data, or withdraw consent (see the <a href="/privacy/">Privacy Policy</a>)</td></tr></tbody></table>
<p>Email: <a href="mailto:{EMAIL}">{EMAIL}</a><br>Phone: <a href="tel:{PHONE_TEL}">{PHONE_TXT}</a><br>Support hours: Monday to Saturday, 10:00 to 18:00 Indian Standard Time (closed on public holidays). Every email is answered within 2 working days.</p>
<h2 id="grievance">2. Grievance Redressal Officer</h2><p><b>{OWNER}</b>, Grievance Redressal Officer, {CO}.<br>Email: <a href="mailto:{EMAIL}?subject=Grievance">{EMAIL}</a> (subject: Grievance)<br>Phone: <a href="tel:{PHONE_TEL}">{PHONE_TXT}</a></p><p>Every grievance is acknowledged within 48 hours of receiving it and resolved within 30 days. If you are not satisfied with the outcome you can complain to the Data Protection Board of India (for personal data) or to the relevant regulator or consumer forum.</p>
<h2>3. Business details</h2><p>{CO}<br>Sole proprietorship of {OWNER}<br>Based in {e(WHERE)}<br>Not registered for GST: GST is not charged.</p>
<h2>4. Payments</h2><p>Online payments are processed by the payment partner Razorpay. Your card number is never seen or kept here. For anything about a payment, write with the payment reference.</p>''')

# ---------------------------------------------------------------- refund and delivery (generic: names no product; rewritten 29 Oct 2026)
EFF2 = "29 October 2026"
# 23 Dec 2026, v0.3.4, WO-04b (owner answer A): the refund page is Version 3.1 because its refund wording changed in 0.3.3.
# The effective date should be the deploy date, which is not known yet, and nothing in this build fills a date at build or
# deploy time, so the date is left as it was. It must be set to the deploy date by hand when the owner deploys.
# (EFF2 is also the Terms page date, and VER2 is also the Shipping page line, so neither is changed: the refund page gets its own line.)
VER2 = f"Version 3.0 · Effective {EFF2} · {TERMS_LINK}"
# 31 Dec 2026: the refund page and the Terms page changed wording (one cancelled-payment sentence), so both carry this date. Set it to the deploy date if the deploy is on another day.
EFF3 = "31 December 2026"
VER_REFUND = f"Version 3.2 · Effective {EFF3} · {TERMS_LINK}"

# 23 Dec 2026, v0.3.3, WO-04 (owner answer D-06 A): the owner's one refund sentence, with "with the game" replaced by "with your account"
# because these are software services, not games. It replaces "no refund" in the opening lines, the table and section 2.3; nothing else changed.
PAGES["refund/index.html"] = doc("Cancellation and Refund Policy", f"Cancellation, rescheduling and refund policy of {CO}. Only digital products are sold.", "/refund/", VER_REFUND,
  "This is a software business. Everything sold is digital and delivered over the internet. For an online software service you pay per order, and the order can be rescheduled to any date within 365 days of payment. If a paid order is cancelled before its start, the payment comes back as Moneypenny Credits in the same currency, valid for at least 365 days from the day of cancellation; a wrong or double charge is refunded in full. Custom software follows your written quotation.",
  f"""<h2>At a glance</h2><div class="tw"><table><thead><tr><th>Service</th><th>You pay for</th><th>After payment</th><th>Rescheduling</th><th>Full policy</th></tr></thead><tbody>
<tr><td>Online software services</td><td>One order</td><td>If a paid order is cancelled before its start, the payment comes back as Moneypenny Credits in the same currency, valid for at least 365 days from the day of cancellation; a wrong or double charge is refunded in full.</td><td>At no charge, to any date within 365 days of payment</td><td><a href="#online">Section 2</a></td></tr>
<tr><td>Custom software</td><td>The quotation</td><td>As the quotation</td><td>As the quotation</td><td><a href="#custom">Section 3</a></td></tr></tbody></table></div>
<h2>1. All services are digital</h2><p>This is a software business. No physical goods are sold and no physical products or services are delivered. Everything is delivered online (see the <a href="/shipping/">Shipping and Delivery Policy</a>).</p>
<h2 id="online">2. Online software services</h2>
<h3>2.1 What you are paying for</h3><p>You pay per order. One payment is for one order, for the number of users you chose, at the price shown on the payment page. Setting up an order costs nothing.</p>
<h3>2.2 An order that has not been paid for</h3><p>It can be cancelled at any time. Nothing is charged.</p>
<h3>2.3 After payment</h3><p>If a paid order is cancelled before its start, the payment comes back as Moneypenny Credits in the same currency, valid for at least 365 days from the day of cancellation; a wrong or double charge is refunded in full.</p>
<h3>2.4 Rescheduling for 365 days</h3><p>After you pay, you can move the order to a new date and time, at no charge, to any date within 365 days from the date of payment.</p>
<h3>2.5 Cancelling a paid order</h3><p>If you cancel a paid order before its start, the payment comes back as credit for a new order, valid for at least 365 days from the day of cancellation. Credit is not money and cannot be paid out or transferred. You are e-mailed before it lapses.</p>
<h3>2.6 After the start time, and after 365 days</h3><p>Once the start time has passed, the order has started and cannot be moved or cancelled. A paid order that is not used within 365 days from the date of payment lapses, and the payment is not refunded.</p>
<h3>2.7 If the software fails</h3><p>If a paid order cannot run because of a fault in the software, it is moved to a new date at no charge. If it cannot be provided at all within the 365 days, the amount paid is refunded.</p>
<h3>2.8 A wrong or double charge</h3><p>If a payment was taken more than once, or the amount charged is not the amount shown on the payment page, or money was taken and the order was not created, the excess or the whole amount is refunded. Write to <a href="mailto:{EMAIL}?subject=Billing">{EMAIL}</a> with the subject "Billing", the payment reference, the amount and the date. The decision is confirmed in writing. An approved refund is started within 7 working days to the original payment method; your bank or card issuer may take a further 5 to 7 working days to show it.</p>
<h2 id="custom">3. Custom software</h2><p>For custom work, the cancellation terms are in your written quotation. If none are stated, you can stop at any time, you pay for the work already done, and any advance beyond that is refunded.</p>
<h2>4. If you disagree</h2><p>Please write first, before raising a dispute with your bank, so that a wrong charge can be fixed quickly. For anything about personal data, use the grievance route in the <a href="/privacy/">Privacy Policy</a>.</p>""")

PAGES["shipping/index.html"] = doc("Shipping and Delivery Policy", f"Shipping and delivery policy of {CO}: a software business; no physical products or services are delivered, and everything is delivered online.", "/shipping/", VER2,
  "This is a software business. No physical products or services are delivered. Everything provided is a digital service or product delivered over the internet. Nothing is shipped and there are no shipping charges.",
  f'''<h2>1. What is delivered</h2><div class="tw"><table><thead><tr><th>Service</th><th>What is delivered</th><th>How and when</th></tr></thead><tbody>
<tr><td>Online software services</td><td>Use of the service for the number of users you paid for, with the console and the links to share</td><td>In your account and by e-mail, within minutes after Razorpay confirms the payment. The service runs on the date and time you set. If you pay after the start time, it starts about 2 minutes after the payment is confirmed.</td></tr>
<tr><td>Custom software</td><td>The software, access or documents in your accepted quotation</td><td>By secure download link, access to a hosted system or code repository, or e-mail, on the dates in the quotation; if there is no date, you are told in writing within 2 working days after your payment is confirmed</td></tr></tbody></table></div>
<h2>2. No physical delivery</h2><p>Nothing physical is shipped, couriered or handed over, and no delivery address is needed. There is nothing to return.</p>
<h2>3. What you need</h2><p>A working internet connection, a current web browser and an e-mail address you can read.</p>
<h2>4. Charges</h2><p>There is no shipping or delivery charge. The only amount is the one shown on the payment page or in your quotation.</p>
<h2>5. If something does not arrive</h2><p>Check your spam folder first. Then write to <a href="mailto:{EMAIL}?subject=Support">{EMAIL}</a> with the subject "Support" and your payment reference or invoice number. It will be resent, fixed, or you will be told what is holding it up. If the fault is on this side and delivery is not possible, the <a href="/refund/">Cancellation and Refund Policy</a> applies.</p>''')

# ---------------------------------------------------------------- privacy
PAGES["privacy/index.html"] = doc("Privacy Policy", f"How {CO} collects, uses and protects personal data.", "/privacy/", "Version 1.0 · Effective " + EFFECTIVE,
  "Only the least needed is collected: who you are, how to reach you, what you paid for, and the technical records needed to keep this website secure. Personal data is not sold, no advertising is shown, and this website sets no cookies. You can ask to see, correct or delete your data, and complain, and then go on to the Data Protection Board of India.",
  f'''<h2>1. Who is responsible</h2><p>{CO}, the trade name of {OWNER}, an individual in India (the "Business"). For the personal data described in this policy the Business decides why and how it is used (it is the "Data Fiduciary" under the Digital Personal Data Protection Act, 2023). For an online service that you set up for other people, you are in charge of those people's data and the Business processes it for you.</p>
<h2>2. What is collected</h2><table><thead><tr><th>What</th><th>Examples</th><th>How</th></tr></thead><tbody>
<tr><td>Contact details</td><td>Name, email, phone, organisation</td><td>You, when you write or pay</td></tr>
<tr><td>Payment details</td><td>Name, e-mail, mobile number (if you gave it), organisation, what you paid for, the invoice and payment reference, and from Razorpay the payment method, the last four digits of a card or a masked UPI id, the bank and the bank reference. Card numbers are never seen or kept here; Razorpay handles the payment.</td><td>You</td></tr>
<tr><td>Mail you send</td><td>Messages and attachments, sender address</td><td>You</td></tr>
<tr><td>Technical data</td><td>IP address, browser type, date and time, pages requested</td><td>Automatically, in the hosting provider's logs. This website sets no advertising or analytics cookies.</td></tr></tbody></table>
<p>Sensitive personal data such as health records, biometric data or passwords is not intentionally collected through this website. The website is not directed at children.</p>
<p><b>Online services.</b> Data of the people you invite is kept only as long as the service needs it and is then deleted, as the notice shown inside that service says. Billing data is kept for audit and tax reasons.</p>
<h2>3. Why it is used</h2><ul><li>To answer you, deliver what you paid for and give support.</li><li>To invoice, take payment and meet tax and accounting duties.</li><li>To handle grievances and data requests.</li><li>To keep this website secure and fix faults.</li><li>To protect or defend legal rights and comply with lawful orders.</li></ul>
<p>Personal data is not used for advertising, is not sold, and is not used to train artificial-intelligence models.</p>
<h2>4. Who receives it</h2><table><thead><tr><th>Recipient</th><th>Why</th></tr></thead><tbody>
<tr><td>Razorpay</td><td>To take and reconcile online payments</td></tr>
<tr><td>Cloudflare</td><td>To host and protect this website and the services</td></tr>
<tr><td>Resend</td><td>To send e-mail (sign-in codes, invoices, reports)</td></tr>
<tr><td>Google (email)</td><td>To receive the mail you send</td></tr>
<tr><td>GitHub (private repository)</td><td>To keep a nightly copy of the payment ledger. The copy has amounts, dates and reference numbers only: no payer name, e-mail or mobile number</td></tr>
<tr><td>Professional advisers and auditors</td><td>To advise the Business, under duties of confidence</td></tr>
<tr><td>Courts, the Data Protection Board of India, police and other authorities</td><td>Only where the law requires or a lawful order is received</td></tr></tbody></table>
<p>Transfers outside India are made as section 16 of the Digital Personal Data Protection Act, 2023 allows.</p>
<h2>5. How long it is kept</h2><ul><li><b>An order that was not paid:</b> 30 days, then it is deleted.</li><li><b>Billing data:</b> kept for audit and tax reasons.</li><li><b>Online services:</b> as the notice inside the service says.</li><li><b>Mail and support records:</b> as long as needed to deal with the matter, then deleted, unless a dispute or legal duty needs them kept longer.</li><li><b>Website and hosting logs:</b> a short operational period, and longer where the law requires.</li></ul>
<h2>6. Security</h2><p>Encrypted connections are used, only what is needed is stored, and access is limited. No system is perfectly secure; if there is a personal data breach that the law requires to be reported, it is reported to the Data Protection Board of India and to the people affected.</p>
<h2>7. Your rights</h2><p>You may ask to be shown the personal data held about you, and to have it corrected, completed or deleted; to withdraw a consent you gave; and to nominate another person to exercise these rights for you if you die or cannot act (section 14 of the Digital Personal Data Protection Act, 2023). To nominate, write with the subject "Nomination" and give the person's name and how to reach them. Write to <a href="mailto:{EMAIL}?subject=Data%20request">{EMAIL}</a> with the subject "Data request". Your identity is verified and the answer comes within the time the law allows.</p>
<h2>8. Grievance Officer</h2><p><b>{OWNER}</b>, Grievance Officer. Email <a href="mailto:{EMAIL}?subject=Grievance">{EMAIL}</a> (subject: Grievance) or phone <a href="tel:{PHONE_TEL}">{PHONE_TXT}</a>. Every grievance is acknowledged within 48 hours and resolved within 30 days. If you are not satisfied you may complain to the Data Protection Board of India.</p>
<h2>9. Changes</h2><p>This policy is updated when the practice changes, and the new effective date is shown at the top.</p>''')

# ---------------------------------------------------------------- terms
# 23 Dec 2026, v0.3.4, WO-04b (owner answer A): section 5 now carries the same one refund sentence as the refund page, in place of
# "there is no refund after payment" and "A wrong or double charge is refunded." Nothing else on the Terms page changed.
PAGES["terms/index.html"] = doc("Terms and Conditions", f"Terms for using the website and services of {CO}.", "/terms/", f"Version 1.2 · Effective {EFF3}",
  "These terms cover this website, online payments and the software services. A written quotation for a custom job adds the details of that job. Indian law applies.",
  f'''<h2>1. Who is who and what these terms cover</h2><p>These terms are between you and {CO}, the trade name of {OWNER}, an individual in India, based in {e(WHERE)}. They apply to this website, to online payments and to the software services provided. If a written quotation for a custom job differs from these terms on a point, the quotation prevails for that job.</p>
<h2>2. Using the website</h2><p>You may read and use this website for lawful purposes. Do not try to break, overload or gain unauthorised access to it, and do not copy it in a way that suggests it is yours.</p>
<h2>3. Online services</h2><p>An online software service is provided as described when you order it. Setting up an order costs nothing; a paid order needs payment before it starts. You are responsible for how you use it and for the people you invite.</p>
<h2>4. Prices and payment</h2><p>The price is shown on the payment page, or in your written quotation, before you pay. Prices are in Indian rupees and are the whole amount: the business is not registered for GST, so none is added. Online payments are processed by Razorpay under its own terms. An invoice is e-mailed for every payment. See the <a href="/refund/">Cancellation and Refund Policy</a> and the <a href="/shipping/">Shipping Policy</a>.</p>
<h2>5. Cancelling, rescheduling and refunds</h2><p>Only digital products are sold. For an online software service you pay per order, and the order can be rescheduled to any date within 365 days from the date of payment. If a paid order is cancelled before its start, the payment comes back as Moneypenny Credits in the same currency, valid for at least 365 days from the day of cancellation; a wrong or double charge is refunded in full. See the <a href="/refund/">Cancellation and Refund Policy</a>.</p>
<h2>6. Your responsibilities</h2><p>Please give correct information. You are responsible for the people and data you put into a service and for having the right to use them, including personal data. Keep any link or key you are given private; you are responsible for what is done with it.</p>
<h2>7. What is not promised</h2><p>Care and reasonable skill are used. Software can still be wrong or unavailable at times. Nothing provided here is legal, tax or professional advice or a guarantee of any result.</p>
<h2>8. Limit of liability</h2><p>To the fullest extent the law allows: the Business is not liable for indirect or consequential loss, lost profits, lost data or goodwill; and its total liability for any claim connected with a payment is limited to the amount you paid for it. Nothing in these terms limits liability that the law does not allow to be limited, including for fraud or wilful misconduct.</p>
<h2>9. Governing law and disputes</h2><p>These terms are governed by the laws of India. Write describing any dispute and it will be settled in good faith within 30 days where possible. A dispute not settled in that time is decided by arbitration under the Arbitration and Conciliation Act, 1996 by a sole arbitrator agreed by the parties. The seat of arbitration and the courts are in New Delhi, India, and the language is English.</p>
<h2>10. General</h2><p>These terms, with any quotation and the <a href="/privacy/">Privacy Policy</a>, are the whole agreement on their subject. If a part is unenforceable the rest stays in force. These terms may be updated; the new version applies from its effective date. Questions: <a href="mailto:{EMAIL}">{EMAIL}</a>.</p>''')

# ---------------------------------------------------------------- the ₹1 payment test (owner order 14 Oct 2026). The order and the check run in functions/api/pay/paytest*.js; the page script is static/paytest.js.
PAGES["paytest/index.html"] = head(f"Test a payment (₹1) · {CO}", f"Pay ₹1 to see how paying works at {CO}. It buys nothing, and a receipt comes to your e-mail.", "/paytest/", "noindex, follow") + f'''<main id="main"><div class="pt"><h1>Test a payment</h1>
<p class="lead">Pay <b>₹1</b> to see how paying works here. It buys nothing. A receipt comes to your e-mail.</p>
<div class="pt-card"><form id="pt-form" novalidate>
<label for="pt-name">Your name</label><input id="pt-name" type="text" autocomplete="name" maxlength="80" required>
<label for="pt-email">Your e-mail (the receipt comes here)</label><input id="pt-email" type="email" autocomplete="email" maxlength="120" required>
<div id="pt-msg" class="pt-msg" role="status" aria-live="polite" hidden></div>
<button id="pt-go" class="pt-go" type="submit">Pay ₹1 (test)</button>
<p class="pt-small">This ₹1 test buys nothing and is not refunded. Read the <a href="/terms/">Terms and Conditions</a> and the <a href="/refund/">Refund Policy</a>.</p>
<p class="pt-small">Safe payment by Razorpay to {CO}. Your card or UPI details are never seen here.</p>
<noscript><p class="pt-msg bad">This page needs JavaScript to open the payment window.</p></noscript></form></div>
<div id="pt-done" class="pt-card pt-done" hidden tabindex="-1"><div class="tick" aria-hidden="true">&#10003;</div><h2>Payment received. The test worked.</h2>
<p>You paid ₹1. Nothing was bought and nothing else will happen.</p><p class="pt-ref">Receipt number: <span id="pt-ref"></span></p><p class="pt-small" id="pt-mail"></p>
<button id="pt-again" class="pill solid" type="button">Test again</button></div></div></main><script src="/paytest.js?v=0.3.1" defer></script>''' + foot()

PAGES["offline/index.html"] = head(f"You are offline · {CO}", "You are offline. Please check your internet connection and try again.", "/offline/", "noindex, follow") + '''<main id="main"><div class="doc"><h1>You are offline</h1><p class="intro">Please check your internet connection and try again. Pages you have already opened still open without internet. Payments need internet.</p><p><a class="pill solid" href="/">Home</a></p></div></main>''' + foot()

PAGES["404.html"] = head(f"Page not found · {CO}", "Page not found.", "/404.html", "noindex, follow") +'''<main id="main"><div class="doc"><h1>That page is not here</h1><p>Please go back to the <a href="/">home page</a> or <a href="/contact/">get in touch</a>.</p></div></main>''' + foot()
PAGES["console/index.html"] = open(os.path.join(HERE, "static", "console.html"), encoding="utf-8").read()  # private owner console: not in the sitemap, not linked, noindex; its numbers come from /api/console/data after sign-in
PAGES["console/visitors/index.html"] = open(os.path.join(HERE, "static", "visitors.html"), encoding="utf-8").read()  # private owner visitor dashboard: same rules as the console (noindex, not linked, numbers come from /api/console/visitors after sign-in)
PATHS = ["/", "/about/", "/contact/", "/terms/", "/privacy/", "/refund/", "/shipping/"]

def write(rel, content):
    p = os.path.join(OUT, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="\n") as f: f.write(content)

# Payment frame (Option 1, 2026-10-11): Corporate Tambola shows this page inside its own payment screen. Razorpay Checkout runs HERE, so Razorpay sees only this registered website.
PAYFRAME_HTML = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Secure payment</title>
<style>html,body{margin:0;height:100%;background:transparent}@@MARKCSS@@</style></head><body>@@MARK@@<script src="/payframe/pay.js"></script></body></html>
"""
# Owner ruling 3 Dec 2026: the pay frame carries the 139 mark too, first in the body, drawn with the two .mark139 rules of site.css copied verbatim (the frame loads no stylesheet).
_MARKCSS = "".join(l.strip() for l in open(os.path.join(HERE, "site.css"), encoding="utf-8") if l.startswith(".mark139"))
assert _MARKCSS.count(".mark139{") == 1 and _MARKCSS.count(".mark139 span{") == 1
PAYFRAME_HTML = PAYFRAME_HTML.replace("@@MARKCSS@@", _MARKCSS).replace("@@MARK@@", MARK139)
# The visitor dashboard (from the credit-order branch) gets the same mark at build time, first in its body, so the Devanagari mark stays only in the files that draw it.
assert PAGES["console/visitors/index.html"].count("</style></head><body>") == 1
PAGES["console/visitors/index.html"] = PAGES["console/visitors/index.html"].replace("</style></head><body>", _MARKCSS + "</style></head><body>" + MARK139, 1)
PAYFRAME_JS = """// Runs Razorpay Checkout for an approved parent page. The parent sends the order; the result goes back to the parent only. Nothing is stored here.
(function () {
  var ALLOWED = ["https://corporatetambola.com", "https://www.corporatetambola.com", "https://games.corporatetambola.com", "https://housie.corporatetambola.com", "https://console.corporatetambola.com", "https://bingo.corporatetambola.com", "https://tictactoe.corporatetambola.com", "https://snakes.corporatetambola.com", "https://luck.corporatetambola.com", "https://luckydraw.corporatetambola.com", "https://corporate-tambola.pages.dev", "https://rajat-agarwal-startup-coach.pages.dev", "https://startup.rajatsir.com", "https://dpdp.veridian-aios.com", "https://app.veridian-aios.com"];
  var okOrigin = function (o) { return ALLOWED.indexOf(o) >= 0 || /^http:[/][/](localhost|127[.]0[.]0[.]1)(:[0-9]+)?$/.test(o); };
  var parentWin = window.parent, started = false;
  if (parentWin === window) return;
  var say = function (origin, msg) { parentWin.postMessage(msg, origin); };
  window.addEventListener("message", function (ev) {
    if (ev.source !== parentWin || !okOrigin(ev.origin) || started) return;
    var d = ev.data; if (!d || d.t !== "open" || !d.opts || typeof d.opts.key !== "string" || typeof d.opts.order_id !== "string") return;
    started = true; var o = d.opts, back = ev.origin;
    var load = function (cb) { if (window.Razorpay) return cb(); var s = document.createElement("script"); s.src = "https://checkout.razorpay.com/v1/checkout.js"; s.onload = cb; s.onerror = function () { say(back, { t: "failed", message: "Could not reach the payment service. Check your internet and try again." }); }; document.head.appendChild(s); };
    load(function () {
      try {
        var box = new window.Razorpay({
          key: o.key, order_id: o.order_id, amount: o.amount, currency: o.currency, name: o.name, description: o.description, prefill: o.prefill, notes: o.notes, theme: o.theme, config: o.config,
          handler: function (r) { say(back, { t: "paid", resp: { razorpay_order_id: r.razorpay_order_id, razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature } }); },
          modal: { ondismiss: function () { say(back, { t: "dismissed" }); } }
        });
        if (box.on) box.on("payment.failed", function (r) { say(back, { t: "failed", message: (r && r.error && r.error.description) || "The payment failed. Nothing was charged." }); });
        box.open();
      } catch (e) { say(back, { t: "failed", message: "Could not open the payment window. Please try again." }); }
    });
  });
  // tell every approved parent this frame is ready (the parent answers once)
  ALLOWED.concat(["http://localhost:8787", "http://localhost:3000", "http://127.0.0.1:8787"]).forEach(function (o) { try { parentWin.postMessage({ t: "ready" }, o); } catch (e) {} });
})();
"""

if os.path.isdir(OUT):
    for name in os.listdir(OUT):
        q = os.path.join(OUT, name); shutil.rmtree(q) if os.path.isdir(q) else os.remove(q)
for rel, c in PAGES.items(): write(rel, c)
shutil.copy(os.path.join(HERE, "site.css"), os.path.join(OUT, "site.css"))
shutil.copytree(os.path.join(HERE, "fonts"), os.path.join(OUT, "fonts"), dirs_exist_ok=True)
write("payframe/index.html", PAYFRAME_HTML); write("payframe/pay.js", PAYFRAME_JS)
for name in [n for n in os.listdir(os.path.join(HERE, "static")) if n not in ("console.html", "visitors.html")]: shutil.copy(os.path.join(HERE, "static", name), os.path.join(OUT, name))  # icons, og.png, manifest, service worker, pwa.js, paytest.js
write("logo.svg", LOGO)
write("robots.txt", f"User-agent: *\nAllow: /\nSitemap: {SITE_URL}/sitemap.xml\n")
write("sitemap.xml", '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "".join(f"<url><loc>{SITE_URL}{p}</loc><changefreq>monthly</changefreq></url>\n" for p in PATHS) + "</urlset>\n")
write("_headers", """/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
/payframe/*
  ! X-Frame-Options
  ! Content-Security-Policy
  ! Permissions-Policy
  Referrer-Policy: strict-origin-when-cross-origin
  Cache-Control: no-cache
  Content-Security-Policy: default-src 'self'; script-src 'self' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src https://api.razorpay.com https://checkout.razorpay.com https://lumberjack.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; frame-ancestors https://corporatetambola.com https://www.corporatetambola.com https://games.corporatetambola.com https://housie.corporatetambola.com https://console.corporatetambola.com https://bingo.corporatetambola.com https://tictactoe.corporatetambola.com https://snakes.corporatetambola.com https://luck.corporatetambola.com https://luckydraw.corporatetambola.com https://corporate-tambola.pages.dev https://rajat-agarwal-startup-coach.pages.dev https://startup.rajatsir.com https://dpdp.veridian-aios.com https://app.veridian-aios.com; base-uri 'none'; form-action 'none'
/paytest/*
  ! Content-Security-Policy
  ! Permissions-Policy
  Referrer-Policy: strict-origin-when-cross-origin
  Cache-Control: no-cache
  Content-Security-Policy: default-src 'self'; script-src 'self' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://lumberjack.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
/sw.js
  Cache-Control: no-cache
/manifest.webmanifest
  Cache-Control: public, max-age=3600
  Content-Type: application/manifest+json
/*.png
  Cache-Control: public, max-age=86400
/fonts/*
  Cache-Control: public, max-age=31536000, immutable
/site.css
  Cache-Control: public, max-age=3600
/*.svg
  Cache-Control: public, max-age=86400
""")
# Old addresses that no longer have a page: send them to a generic page instead of a 404 (other sites may still link here).
write("_redirects", "/pricing / 301\n/pricing/ / 301\n/policies /refund/ 301\n/policies/ /refund/ 301\n/policies/* /refund/ 301\n")
print("built", len(PAGES), "pages ->", OUT)
