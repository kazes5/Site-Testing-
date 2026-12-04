// Rule catalog: plain-language text for every finding rule id, used by the report (both
// editions) and by the dashboard's findings table for group titles. Pure data, importable
// on the client. Dev A owns the entries; add one for every ruleId an action can emit.
import type { Severity } from "../actions/types";

export interface RuleInfo {
  id: string; // "<action>:<rule>"
  title: string; // short technical title, e.g. "Broken link"
  plainTitle: string; // client wording, e.g. "Some links lead nowhere"
  whatItMeans: string; // one or two sentences, no jargon
  whyItMatters: string; // visitor or business impact
  impact: string; // one line for the client edition
  recommendation: string; // default fix when the finding carries none
  helpUrl?: string;
  defaultSeverity?: Severity;
}

// Wording guide: plainTitle / whatItMeans / whyItMatters / impact are read by clients, so no
// jargon, no rule ids, no selectors, and no more alarm than the issue deserves (say when
// something is a best practice rather than a vulnerability). `recommendation` is the default
// fix for the people who will make it; findings usually carry a more specific one.
export const RULES: Record<string, RuleInfo> = {
  // ---------- smoke ----------
  "smoke:http-error": {
    id: "smoke:http-error",
    title: "Page returns an HTTP error",
    plainTitle: "Some pages show an error instead of their content",
    whatItMeans:
      "When we opened these pages, the server answered with an error code (such as 404 Not Found or 500 Server Error) instead of the normal page.",
    whyItMatters: "Visitors who reach these pages see an error message, and search engines may drop them from their results.",
    impact: "Visitors reaching these pages cannot see their content.",
    recommendation:
      "Restore the page or redirect its old address to the right replacement; for server errors, check the server logs for that address and fix the cause.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Status",
    defaultSeverity: "serious",
  },
  "smoke:console-error": {
    id: "smoke:console-error",
    title: "Console error",
    plainTitle: "Pages report errors in the background",
    whatItMeans:
      "While the page loaded, the browser recorded an error message from the site's code. Visitors do not see these messages, but they point to something that did not work as intended.",
    whyItMatters:
      "Often nothing visible is wrong, but such errors can mean that a feature, a tracking tool or part of the page silently failed.",
    impact: "A part of the page may not work as intended.",
    recommendation: "Open the page with the browser's developer tools, find the code that logs the error and fix its cause.",
    defaultSeverity: "moderate",
  },
  "smoke:page-error": {
    id: "smoke:page-error",
    title: "Uncaught JavaScript exception",
    plainTitle: "A script on some pages stops with an error",
    whatItMeans:
      "A piece of the site's code ran into an error it did not handle, and the browser stopped running that piece of code at that point.",
    whyItMatters:
      "Anything that code was supposed to do afterwards, such as opening a menu, loading content or sending a form, may not happen for visitors.",
    impact: "Interactive features on these pages may be broken.",
    recommendation:
      "Fix the script that throws the error (the browser's developer tools show where it happens) and handle the failure case so the rest of the page keeps working.",
    defaultSeverity: "serious",
  },
  "smoke:failed-resource": {
    id: "smoke:failed-resource",
    title: "Failed sub-resource request",
    plainTitle: "Some images, scripts or data fail to load",
    whatItMeans:
      "A page asked the server for a file or data (an image, a script, a style sheet or a background request) and did not get it, for example because it is missing or the server returned an error.",
    whyItMatters:
      "Visitors may see broken images, missing styling or content that never appears, and the page may load more slowly while the browser waits.",
    impact: "Parts of these pages may be missing or look broken.",
    recommendation: "Restore the missing file or fix the failing service, or remove the reference to it from the page.",
    defaultSeverity: "moderate",
  },
  "smoke:mixed-content": {
    id: "smoke:mixed-content",
    title: "Mixed content (http resource on an https page)",
    plainTitle: "Secure pages load some files over an insecure connection",
    whatItMeans:
      "These pages are served securely (https), but load at least one file over a plain, unencrypted connection (http).",
    whyItMatters:
      "Browsers block or flag such files, so parts of the page may not appear, and the unencrypted file could be altered on the way to the visitor.",
    impact: "Some content may be blocked and the page may lose its secure padlock.",
    recommendation:
      'Load every file over https (or with a relative address) and add the "upgrade-insecure-requests" directive to the Content-Security-Policy.',
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content",
    defaultSeverity: "moderate",
  },

  // ---------- links ----------
  "links:broken": {
    id: "links:broken",
    title: "Broken link",
    plainTitle: "Some links lead nowhere",
    whatItMeans:
      "These links point to addresses that return an error or cannot be reached, so clicking them does not open the intended page.",
    whyItMatters: "Visitors hit a dead end and may leave, and broken links make a site look less maintained to both people and search engines.",
    impact: "Visitors who click these links reach an error instead of the page they wanted.",
    recommendation: "Update each link to the page's current address, restore the missing page, or remove the link from the pages listed.",
    defaultSeverity: "serious",
  },
  "links:redirect-chain": {
    id: "links:redirect-chain",
    title: "Redirect chain",
    plainTitle: "Some links take several detours before arriving",
    whatItMeans:
      "These links work, but the visitor is forwarded through two or more intermediate addresses before reaching the final page.",
    whyItMatters: "Each detour adds a little waiting time, and search engines may pass on less of a page's ranking through long chains.",
    impact: "Slightly slower page loads for visitors who follow these links.",
    recommendation: "Point the links directly at the final address, and make old addresses redirect there in a single step.",
    defaultSeverity: "minor",
  },
  "links:https-downgrade": {
    id: "links:https-downgrade",
    title: "Link downgrades from HTTPS to HTTP",
    plainTitle: "Some links leave the secure version of the site",
    whatItMeans: "These links take visitors from a secure (https) page to an address that uses a plain, unencrypted connection (http).",
    whyItMatters:
      'On the unencrypted page, what visitors see and type can be read or changed by others on the same network, and browsers may show a "Not secure" warning.',
    impact: "Visitors may land on pages that browsers mark as not secure.",
    recommendation: "Use the https:// address in these links and make sure the target never redirects back to http://.",
    defaultSeverity: "moderate",
  },

  // ---------- form-validation ----------
  "form-validation:required-not-enforced": {
    id: "form-validation:required-not-enforced",
    title: "Required fields not enforced",
    plainTitle: "Forms can be sent with required fields left empty",
    whatItMeans:
      "We left fields empty that the form needs, and the form neither stopped us nor showed a message. (Our test never lets such incomplete forms reach your server.)",
    whyItMatters:
      "Visitors may send incomplete forms without noticing, and you may receive enquiries or sign-ups that are missing essential details.",
    impact: "Incomplete submissions and frustrated visitors.",
    recommendation:
      "Make the form check required fields before sending and show a clear message next to each empty field; check them on the server as well.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Learn/Forms/Form_validation",
    defaultSeverity: "serious",
  },
  "form-validation:format-not-enforced": {
    id: "form-validation:format-not-enforced",
    title: "Format validation not enforced",
    plainTitle: "Forms accept badly formatted entries",
    whatItMeans:
      "We typed values in the wrong format (for example an email address without an @) and the form accepted them without a message.",
    whyItMatters:
      "Typos go unnoticed, so you may be unable to reach people who contacted you, and visitors miss the chance to correct their entry.",
    impact: "Contact details and other entries may be unusable.",
    recommendation: "Check the format in the browser (the right field type or a pattern) and show a helpful message; check it on the server as well.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Learn/Forms/Form_validation",
    defaultSeverity: "moderate",
  },
  "form-validation:length-not-enforced": {
    id: "form-validation:length-not-enforced",
    title: "Length limits not enforced",
    plainTitle: "Forms accept entries that are too short or too long",
    whatItMeans: "Fields that have a minimum or maximum length accepted entries outside those limits without a message.",
    whyItMatters: "Entries may be cut off or rejected later by your systems, and visitors are not told what is expected.",
    impact: "Some entries may be incomplete or rejected later.",
    recommendation: "Enforce the length limits in the form with a visible message, and apply the same limits on the server.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Learn/Forms/Form_validation",
    defaultSeverity: "minor",
  },
  "form-validation:range-not-enforced": {
    id: "form-validation:range-not-enforced",
    title: "Range limits not enforced",
    plainTitle: "Forms accept numbers outside the allowed range",
    whatItMeans: "Number fields with a lowest or highest allowed value accepted values outside that range without a message.",
    whyItMatters: "Impossible values (such as an age of 5 where 18 is the minimum) can reach your systems and may need manual correction.",
    impact: "Some entries may contain values you cannot use.",
    recommendation: "Enforce the minimum and maximum in the form with a visible message, and apply the same range on the server.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Learn/Forms/Form_validation",
    defaultSeverity: "minor",
  },

  // ---------- flows ----------
  "flows:js-error-on-click": {
    id: "flows:js-error-on-click",
    title: "Script error after a click",
    plainTitle: "Some buttons cause an error in the page's code",
    whatItMeans: "When we clicked these buttons or links, a piece of the site's code ran into an error it did not handle.",
    whyItMatters: "Whatever the button was meant to do (open a panel, load more content, save a choice) may silently not happen for visitors.",
    impact: "Some buttons may not work as intended.",
    recommendation: "Click the control with the browser's developer tools open, find the script that throws the error and fix it.",
    defaultSeverity: "moderate",
  },

  // ---------- flow-tests ----------
  "flow-tests:flow-failed": {
    id: "flow-tests:flow-failed",
    title: "Flow replay failed",
    plainTitle: "A path through the site no longer works",
    whatItMeans:
      "We replayed a sequence of clicks (for example opening a dialog or switching a tab) and it did not end where it should: a button was missing, did not respond, or led somewhere else.",
    whyItMatters: "Visitors following the same path get stuck or end up on the wrong page.",
    impact: "Visitors may not be able to complete this path.",
    recommendation: "Repeat the steps by hand; if the page changed on purpose, update the saved flow, otherwise fix the control that no longer responds.",
    defaultSeverity: "moderate",
  },

  // ---------- negative-paths ----------
  "negative-paths:duplicate-request": {
    id: "negative-paths:duplicate-request",
    title: "Duplicate request on double click",
    plainTitle: "Clicking a button twice sends the action twice",
    whatItMeans:
      "A quick double click on this button made the browser send the same data-changing request twice. (Our test blocked these requests, so nothing was changed on your site.)",
    whyItMatters: "Impatient visitors may add items twice, send a message twice or, worst case, pay twice.",
    impact: "Duplicate orders, messages or entries.",
    recommendation: "Disable the button while the request is in progress and make the server ignore repeated identical requests (an idempotency key).",
    defaultSeverity: "moderate",
  },
  "negative-paths:back-broken": {
    id: "negative-paths:back-broken",
    title: "Back button breaks the flow",
    plainTitle: "The browser's Back button does not work as expected",
    whatItMeans: "After moving on in a flow, pressing the browser's Back button did not return cleanly to the previous page.",
    whyItMatters: "Visitors rely on the Back button; when it fails they get lost or lose what they entered.",
    impact: "Visitors who go back may get lost.",
    recommendation: "Make sure going back restores the previous page without errors; use the History API for in-page navigation.",
    defaultSeverity: "minor",
  },
  "negative-paths:reload-broken": {
    id: "negative-paths:reload-broken",
    title: "Reload breaks the flow",
    plainTitle: "Reloading a page in the middle of a task shows an error",
    whatItMeans: "Reloading the page part-way through a task produced an error or a script problem.",
    whyItMatters: "Visitors reload pages when something seems slow; an error at that point makes them start over or give up.",
    impact: "Visitors who reload may lose their progress.",
    recommendation: "Keep the task's state in the address or the session so every step can be reloaded safely.",
    defaultSeverity: "moderate",
  },
  "negative-paths:expired-session-error": {
    id: "negative-paths:expired-session-error",
    title: "Expired session leads to an error",
    plainTitle: "When a login expires, visitors see an error instead of the login page",
    whatItMeans: "We removed the login session part-way through and reloaded. Instead of being sent to the login page, the site showed an error.",
    whyItMatters: "Logged-in visitors whose session runs out see a broken page instead of a simple request to log in again.",
    impact: "Logged-in visitors may hit error pages.",
    recommendation: "When the session is missing or expired, redirect to the login page (or answer 401/403) instead of failing with a server error.",
    defaultSeverity: "serious",
  },

  // ---------- fuzz ----------
  "fuzz:unescaped-output": {
    id: "fuzz:unescaped-output",
    title: "Unescaped output (HTML injection)",
    plainTitle: "Text typed into a form is shown back as page code",
    whatItMeans:
      "We typed a harmless piece of HTML into a field and the site displayed it as real page content instead of plain text. (We only used a harmless marker.)",
    whyItMatters:
      "This is the typical opening for cross-site scripting: someone could craft a link that runs their own code in your visitors' browsers, for example to steal sessions.",
    impact: "A security weakness that could be abused against visitors.",
    recommendation:
      "Escape user input wherever it is written into the page (template auto-escaping, textContent instead of innerHTML) and add a Content-Security-Policy.",
    helpUrl: "https://owasp.org/www-community/attacks/xss/",
    defaultSeverity: "serious",
  },
  "fuzz:server-error": {
    id: "fuzz:server-error",
    title: "Server error on unusual input",
    plainTitle: "Unusual text in a form makes the server fail",
    whatItMeans: "Typing unusual text (very long text, emoji, special characters) into a field led to a server error.",
    whyItMatters: "Visitors with names or addresses in other scripts, or who paste long text, may be unable to use the form.",
    impact: "Some visitors cannot use this form.",
    recommendation: "Validate and normalise input on the server and handle unexpected characters and lengths without an error.",
    defaultSeverity: "serious",
  },
  "fuzz:js-error": {
    id: "fuzz:js-error",
    title: "Script error on unusual input",
    plainTitle: "Unusual text in a form causes an error in the page",
    whatItMeans: "Typing unusual text into a field caused an error in the site's code.",
    whyItMatters: "Parts of the form, such as suggestions or the send button, may stop working for these visitors.",
    impact: "The form may stop working for some visitors.",
    recommendation: "Handle unexpected characters and lengths in the page's scripts.",
    defaultSeverity: "moderate",
  },
  "fuzz:layout-overflow": {
    id: "fuzz:layout-overflow",
    title: "Layout overflow on long input",
    plainTitle: "Long text breaks the page layout",
    whatItMeans: "Long or unusual text made the page wider than the window, so it scrolls sideways.",
    whyItMatters: "The page looks broken, especially on phones, and some content may be hard to reach.",
    impact: "Pages may look broken with long input.",
    recommendation: "Let long text wrap (overflow-wrap: anywhere) and limit widths so input cannot widen the page.",
    defaultSeverity: "minor",
  },

  // ---------- headers ----------
  "headers:no-https": {
    id: "headers:no-https",
    title: "Page served over plain HTTP",
    plainTitle: "Pages are not served over a secure connection",
    whatItMeans:
      "These pages are delivered over plain http instead of https, so the connection between the visitor and the site is not encrypted.",
    whyItMatters:
      'Others on the same network (for example public Wi-Fi) could read or change what visitors see and type, and browsers label such pages "Not secure".',
    impact: 'Browsers show a "Not secure" warning and visitor data is not protected in transit.',
    recommendation: "Serve every page over https and permanently redirect (301) all http:// addresses to https://.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/Security/Transport_Layer_Security",
    defaultSeverity: "serious",
  },
  "headers:missing-hsts": {
    id: "headers:missing-hsts",
    title: "Missing Strict-Transport-Security (HSTS)",
    plainTitle: "Browsers are not told to always use the secure connection",
    whatItMeans:
      "The site uses https, but does not tell browsers to insist on it, so a visitor's first visit could still start on an insecure connection.",
    whyItMatters: "On an untrusted network, an attacker could intercept that first insecure step. The fix is a single server setting.",
    impact: "A small window in which visitors' connections can be intercepted.",
    recommendation: 'Send "Strict-Transport-Security: max-age=31536000; includeSubDomains" on every https response.',
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Strict-Transport-Security",
    defaultSeverity: "moderate",
  },
  "headers:missing-csp": {
    id: "headers:missing-csp",
    title: "Missing Content-Security-Policy",
    plainTitle: "No policy limits which scripts may run on the pages",
    whatItMeans:
      "The site does not tell browsers which sources of scripts and other content to trust. This is an extra layer of protection, not a vulnerability in itself.",
    whyItMatters:
      "If an attacker ever managed to inject code into a page, such a policy would stop it from running; without one, injected code can act on the visitor's behalf.",
    impact: "Weaker protection if another security problem is ever found.",
    recommendation:
      "Add a Content-Security-Policy header, starting with \"default-src 'self'\" and allowing only the sources the site really uses (try it in report-only mode first).",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP",
    defaultSeverity: "moderate",
  },
  "headers:weak-csp": {
    id: "headers:weak-csp",
    title: "Content-Security-Policy is too permissive",
    plainTitle: "The script policy is too relaxed to protect much",
    whatItMeans:
      "The site has a policy for which scripts may run, but it allows scripts from anywhere or scripts written directly into the page, which removes most of its protection.",
    whyItMatters: "The policy gives little defence against injected code, so it protects less than it appears to.",
    impact: "The existing protection is weaker than intended.",
    recommendation: "Remove 'unsafe-inline' and * from script-src and default-src, and allow the inline scripts you need with nonces or hashes.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP",
    defaultSeverity: "minor",
  },
  "headers:missing-frame-protection": {
    id: "headers:missing-frame-protection",
    title: "Missing clickjacking protection",
    plainTitle: "Other websites can embed these pages",
    whatItMeans: "The site does not stop other websites from showing its pages inside a frame on their own pages.",
    whyItMatters: "A malicious site could show your page invisibly and trick visitors into clicking buttons on it (known as clickjacking).",
    impact: "Visitors could be tricked into unintended clicks on your site.",
    recommendation: "Send \"X-Frame-Options: DENY\" (or SAMEORIGIN), or add \"frame-ancestors 'self'\" to the Content-Security-Policy.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Frame-Options",
    defaultSeverity: "moderate",
  },
  "headers:missing-nosniff": {
    id: "headers:missing-nosniff",
    title: "Missing X-Content-Type-Options: nosniff",
    plainTitle: "Browsers may guess the type of files",
    whatItMeans: "The site does not tell browsers to trust the declared file type, so they may try to guess what a file is.",
    whyItMatters: "In rare cases a browser can treat an uploaded or misconfigured file as a script. This is a recommended best practice.",
    impact: "A small, standard hardening step is missing.",
    recommendation: 'Send "X-Content-Type-Options: nosniff" on every response.',
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Content-Type-Options",
    defaultSeverity: "minor",
  },
  "headers:missing-referrer-policy": {
    id: "headers:missing-referrer-policy",
    title: "Missing Referrer-Policy",
    plainTitle: "Page addresses may be shared with other websites",
    whatItMeans: "When visitors follow a link to another site, their browser may pass on the full address of the page they came from.",
    whyItMatters:
      "If page addresses contain personal details or private codes, these could reach third parties. Modern browsers limit this by default, so the risk is low.",
    impact: "Possible sharing of page addresses with other sites.",
    recommendation: 'Send "Referrer-Policy: strict-origin-when-cross-origin" (or stricter) on every response.',
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Referrer-Policy",
    defaultSeverity: "minor",
  },
  "headers:cookie-no-httponly": {
    id: "headers:cookie-no-httponly",
    title: "Cookie without HttpOnly",
    plainTitle: "Some cookies can be read by scripts on the page",
    whatItMeans: "These cookies are not marked as off-limits to scripts, so code running on the page can read them.",
    whyItMatters:
      "If a cookie keeps visitors logged in and an attacker manages to run code on the page, they could copy it and take over the session. For other cookies the risk is small.",
    impact: "Login or session cookies could be copied if another flaw is exploited.",
    recommendation: "Add the HttpOnly flag to every cookie that scripts do not need to read, especially session and login cookies.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Cookies#restrict_access_to_cookies",
    defaultSeverity: "minor",
  },
  "headers:cookie-no-secure": {
    id: "headers:cookie-no-secure",
    title: "Cookie without Secure",
    plainTitle: "Some cookies may be sent over insecure connections",
    whatItMeans: "These cookies are not restricted to secure connections, so a browser may also send them over plain http.",
    whyItMatters: "On an insecure connection, others on the same network could read the cookie.",
    impact: "Cookies could be exposed on untrusted networks.",
    recommendation: "Add the Secure flag to every cookie set on an https site.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Cookies#restrict_access_to_cookies",
    defaultSeverity: "moderate",
  },
  "headers:cookie-no-samesite": {
    id: "headers:cookie-no-samesite",
    title: "Cookie without SameSite",
    plainTitle: "Some cookies do not say whether other sites may use them",
    whatItMeans:
      "These cookies do not state whether they may be sent along when another website links or posts to your site, so browser defaults decide.",
    whyItMatters:
      "Without this setting, some browsers may send the cookie with requests started by other sites, which can be misused for unwanted actions on a visitor's behalf.",
    impact: "Slightly weaker protection against cross-site requests.",
    recommendation: "Set SameSite=Lax (or Strict) on each cookie; use SameSite=None; Secure only for cookies that must work across sites.",
    helpUrl: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Set-Cookie#samesitesamesite-value",
    defaultSeverity: "minor",
  },

  // ---------- auth-checks ----------
  "auth-checks:exposed-when-logged-out": {
    id: "auth-checks:exposed-when-logged-out",
    title: "Page or API reachable without login",
    plainTitle: "Some members-only content opens without logging in",
    whatItMeans:
      "We opened these addresses while logged in, then again without logging in. Instead of being sent to the login page, the logged-out request still received the content, and the address is not linked from the public pages.",
    whyItMatters:
      "Anyone who knows or guesses the address can read this content without an account, including data meant only for signed-in users.",
    impact: "Members-only content can be read without an account.",
    recommendation:
      "Apply the site's login check on the server to these addresses (redirect to the login page, or answer 401/403 for API calls) before returning any content.",
    helpUrl: "https://owasp.org/Top10/A01_2021-Broken_Access_Control/",
    defaultSeverity: "serious",
  },

  // ---------- idor ----------
  "idor:cross-user-access": {
    id: "idor:cross-user-access",
    title: "Insecure direct object reference (IDOR)",
    plainTitle: "One user can see another user's records",
    whatItMeans:
      "We opened records that belong to one test user (for example an order) with a second test user's login. The second user received the first user's record instead of being refused. We only read pages; nothing was changed.",
    whyItMatters:
      "Any logged-in customer could read other customers' records, such as orders or personal details, simply by changing a number in the address. This is one of the most common causes of data leaks.",
    impact: "Customers' personal records can be read by other customers.",
    recommendation:
      "On every request for a record, check on the server that the logged-in user owns it (or is allowed to see it) and answer 403 or 404 otherwise.",
    helpUrl: "https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/05-Authorization_Testing/04-Testing_for_Insecure_Direct_Object_References",
    defaultSeverity: "critical",
  },

  // ---------- injection ----------
  "injection:reflected-unescaped": {
    id: "injection:reflected-unescaped",
    title: "Reflected input not escaped (XSS)",
    plainTitle: "Text sent in an address or search is shown back as page code",
    whatItMeans:
      "We sent a harmless marker (a piece of formatting code that does nothing) in an address or a search-style field, and the page displayed it as real page code instead of plain text.",
    whyItMatters:
      "This is the typical opening for cross-site scripting: someone could send visitors a crafted link that runs their own code in the visitor's browser, for example to take over a logged-in session.",
    impact: "A security weakness that could be abused against visitors through crafted links.",
    recommendation:
      "Escape user input wherever it is written into the page (template auto-escaping, textContent instead of innerHTML), and add a Content-Security-Policy as a second line of defence.",
    helpUrl: "https://owasp.org/www-community/attacks/xss/",
    defaultSeverity: "serious",
  },
  "injection:sql-error": {
    id: "injection:sql-error",
    title: "SQL error message on a quote character",
    plainTitle: "A quote character in an address makes the site show a database error",
    whatItMeans:
      "Adding a single quote character to a value made the site answer with a database error message. We only sent the quote character; nothing was read from or written to the database.",
    whyItMatters:
      "It usually means visitor input is placed directly into database queries. Attackers look for exactly this sign, because such queries can often be changed to read or alter data.",
    impact: "A likely database weakness that attackers actively look for.",
    recommendation:
      "Use parameterised queries (prepared statements) for every database query that includes user input, and show a generic error page instead of database messages.",
    helpUrl: "https://owasp.org/www-community/attacks/SQL_Injection",
    defaultSeverity: "serious",
  },
  "injection:server-error": {
    id: "injection:server-error",
    title: "Server error on special characters",
    plainTitle: "Special characters in an address or form make the server fail",
    whatItMeans:
      "Harmless special characters (a quote or a bit of formatting code) in a value led to a server error page instead of a normal answer or a validation message.",
    whyItMatters:
      "Visitors who type such characters, for example in names like O'Brien, get an error. Unhandled errors can also point to input that is processed unsafely.",
    impact: "Some visitors get an error page; possibly unsafe input handling.",
    recommendation: "Validate and handle unexpected characters on the server without failing, and check the server logs for these requests.",
    defaultSeverity: "moderate",
  },

  // ---------- rate-limits ----------
  "rate-limits:no-throttling": {
    id: "rate-limits:no-throttling",
    title: "No rate limiting on repeated attempts",
    plainTitle: "A form accepts unlimited attempts",
    whatItMeans:
      "We sent the same form repeatedly with a made-up user name and a wrong password. Every attempt was answered normally: the site never slowed down, asked for a captcha, locked the attempts or asked us to wait.",
    whyItMatters:
      "Without a limit, automated tools can try thousands of passwords against an account, or flood a form with submissions. For login forms this makes password guessing much easier.",
    impact: "Password guessing or form flooding is not slowed down.",
    recommendation:
      "Limit failed attempts per account and per IP address (for example 5 per minute), then answer with 429 and Retry-After or a captcha, and alert on bursts of failures.",
    helpUrl: "https://owasp.org/www-community/controls/Blocking_Brute_Force_Attacks",
    defaultSeverity: "moderate",
  },

  // ---------- a11y ----------
  "a11y:color-contrast": {
    id: "a11y:color-contrast",
    title: "Insufficient colour contrast",
    plainTitle: "Some text is hard to read",
    whatItMeans: "Some text has too little contrast with its background.",
    whyItMatters: "People with low vision, and anyone reading on a phone in sunlight, may not be able to read it.",
    impact: "Some visitors cannot read parts of the text.",
    recommendation: "Darken the text or lighten the background until the contrast ratio is at least 4.5:1 (3:1 for large text).",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.10/color-contrast",
    defaultSeverity: "serious",
  },
  "a11y:image-alt": {
    id: "a11y:image-alt",
    title: "Image without alternative text",
    plainTitle: "Some images have no description",
    whatItMeans: "Some images have no text alternative, so screen readers can only announce them as an image.",
    whyItMatters: "Blind visitors miss what the image shows; if it is a link or button, they cannot tell what it does.",
    impact: "Screen reader users miss the content of some images.",
    recommendation: "Add an alt attribute describing the image, or alt=\"\" for purely decorative images.",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.10/image-alt",
    defaultSeverity: "critical",
  },
  "a11y:label": {
    id: "a11y:label",
    title: "Form field without a label",
    plainTitle: "Some form fields have no label",
    whatItMeans: "Some form fields have no label that assistive technology can read.",
    whyItMatters: "Screen reader users hear only \"edit text\" and do not know what to type.",
    impact: "Some visitors cannot tell what to enter in a field.",
    recommendation: "Give each field a <label for> (or aria-label / aria-labelledby when a visible label is not possible).",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.10/label",
    defaultSeverity: "critical",
  },
  "a11y:button-name": {
    id: "a11y:button-name",
    title: "Button without an accessible name",
    plainTitle: "Some buttons have no name",
    whatItMeans: "Some buttons have no text or label that assistive technology can read.",
    whyItMatters: "Screen reader users hear only \"button\" and do not know what it does.",
    impact: "Some visitors cannot tell what a button does.",
    recommendation: "Put text inside the button, or add aria-label when it only shows an icon.",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.10/button-name",
    defaultSeverity: "critical",
  },
  "a11y:link-name": {
    id: "a11y:link-name",
    title: "Link without an accessible name",
    plainTitle: "Some links have no name",
    whatItMeans: "Some links have no text or label that assistive technology can read.",
    whyItMatters: "Screen reader users cannot tell where these links go.",
    impact: "Some visitors cannot tell where a link leads.",
    recommendation: "Put descriptive text inside the link, or add aria-label when it only shows an icon or image.",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.10/link-name",
    defaultSeverity: "serious",
  },
  "a11y:keyboard-unreachable": {
    id: "a11y:keyboard-unreachable",
    title: "Control not reachable by keyboard",
    plainTitle: "Some controls can't be used without a mouse",
    whatItMeans: "Pressing Tab never reaches some interactive elements.",
    whyItMatters: "People who use a keyboard or switch device instead of a mouse cannot use these controls at all.",
    impact: "Keyboard users cannot use some controls.",
    recommendation: "Use real <button> and <a href> elements, or add tabindex=\"0\" plus Enter/Space handlers to custom controls.",
    defaultSeverity: "serious",
  },
  "a11y:focus-not-visible": {
    id: "a11y:focus-not-visible",
    title: "Focus indicator not visible",
    plainTitle: "It's hard to see where you are when using the keyboard",
    whatItMeans: "Some elements show no visible outline when they receive keyboard focus.",
    whyItMatters: "Keyboard users lose track of where they are on the page.",
    impact: "Keyboard users can lose their place.",
    recommendation: "Keep or restyle the focus outline (for example with :focus-visible) instead of removing it.",
    defaultSeverity: "moderate",
  },
  "a11y:focus-trap": {
    id: "a11y:focus-trap",
    title: "Keyboard focus trap",
    plainTitle: "Keyboard users can get stuck",
    whatItMeans: "Keyboard focus stays on one element when pressing Tab, so the rest of the page can't be reached.",
    whyItMatters: "Keyboard users are stuck and cannot continue without a mouse.",
    impact: "Keyboard users can get stuck on a page.",
    recommendation: "Make sure Tab and Shift+Tab can always move focus onward (and Esc closes dialogs).",
    defaultSeverity: "serious",
  },
  // ---------- performance ----------
  "performance:slow-lcp": {
    id: "performance:slow-lcp",
    title: "Slow Largest Contentful Paint",
    plainTitle: "The main content takes a while to appear",
    whatItMeans: "The biggest image or block of text on these pages took longer than Google recommends (2.5 seconds) to appear.",
    whyItMatters: "Visitors wait looking at an incomplete page; slow pages lose visitors and can rank lower in search results.",
    impact: "Visitors wait longer before they see the page.",
    recommendation: "Load the largest element first: compress and size images, preload the hero image, and cut render-blocking CSS and scripts.",
    helpUrl: "https://web.dev/articles/lcp",
    defaultSeverity: "moderate",
  },
  "performance:layout-shift": {
    id: "performance:layout-shift",
    title: "Layout shift",
    plainTitle: "Content jumps around while loading",
    whatItMeans: "Parts of these pages moved after they first appeared (measured as Cumulative Layout Shift).",
    whyItMatters: "Visitors lose their place or click the wrong thing when content jumps.",
    impact: "Content can move under the visitor's finger or mouse.",
    recommendation: "Reserve space for images, ads and embeds (width/height or aspect-ratio) and avoid inserting content above what is already shown.",
    helpUrl: "https://web.dev/articles/cls",
    defaultSeverity: "moderate",
  },
  "performance:slow-server": {
    id: "performance:slow-server",
    title: "Slow server response",
    plainTitle: "The server is slow to answer",
    whatItMeans: "The server took longer than 0.8 seconds to start sending these pages.",
    whyItMatters: "Everything else on the page waits for the server, so the whole page feels slow.",
    impact: "Pages start loading late.",
    recommendation: "Cache pages (CDN or server cache), optimise slow database queries and check hosting capacity.",
    helpUrl: "https://web.dev/articles/ttfb",
    defaultSeverity: "moderate",
  },
  "performance:heavy-page": {
    id: "performance:heavy-page",
    title: "Heavy page",
    plainTitle: "Some pages are large to download",
    whatItMeans: "These pages download more than 2 MB of data.",
    whyItMatters: "Large pages load slowly on mobile connections and use up visitors' data plans.",
    impact: "Pages load slowly on mobile.",
    recommendation: "Compress and resize images (WebP/AVIF), remove unused scripts and styles, and enable compression.",
    defaultSeverity: "moderate",
  },
  "performance:many-requests": {
    id: "performance:many-requests",
    title: "Many requests",
    plainTitle: "Some pages load a lot of separate files",
    whatItMeans: "These pages load more than 80 separate files (scripts, styles, images, tracking tags).",
    whyItMatters: "Each file adds overhead, especially on mobile, and third-party tags can slow the page down.",
    impact: "Pages may load more slowly than needed.",
    recommendation: "Combine or remove scripts, styles and third-party tags, and lazy-load images below the fold.",
    defaultSeverity: "minor",
  },
  // ---------- responsive ----------
  "responsive:horizontal-overflow": {
    id: "responsive:horizontal-overflow",
    title: "Horizontal overflow",
    plainTitle: "Some pages don't fit on a phone screen",
    whatItMeans: "On smaller screens these pages are wider than the screen, so visitors have to scroll sideways.",
    whyItMatters: "Most visitors use phones; pages that scroll sideways feel broken and hide content off-screen.",
    impact: "Phone visitors have to scroll sideways.",
    recommendation: "Let wide elements shrink (max-width: 100%, flexible widths instead of fixed pixel widths) and test at 390px wide.",
    defaultSeverity: "moderate",
  },
  "responsive:browser-only-error": {
    id: "responsive:browser-only-error",
    title: "Browser-specific script error",
    plainTitle: "Some pages break in certain browsers",
    whatItMeans: "These pages show script errors in one browser (for example Safari's engine or Firefox) but not in others.",
    whyItMatters: "Visitors using that browser may find buttons or features that don't work.",
    impact: "Some features may not work for visitors on certain browsers.",
    recommendation: "Reproduce the error in that browser and fix or polyfill the feature it lacks.",
    defaultSeverity: "serious",
  },
  "responsive:load-failed": {
    id: "responsive:load-failed",
    title: "Page failed to load in a browser or size",
    plainTitle: "Some pages didn't open in every browser",
    whatItMeans: "These pages could not be opened at some screen sizes or in some browsers during the test.",
    whyItMatters: "Visitors in that situation may not be able to see the page at all.",
    impact: "Some visitors may not be able to open these pages.",
    recommendation: "Open the page in that browser and size and check for browser-specific redirects or errors.",
    defaultSeverity: "serious",
  },
  // ---------- visual ----------
  "visual:changed": {
    id: "visual:changed",
    title: "Visual change since baseline",
    plainTitle: "Some pages look different than before",
    whatItMeans: "The screenshots of these pages differ from the same pages in an earlier test run (the baseline).",
    whyItMatters: "Unexpected visual changes after a release often mean broken styles, missing images or layout bugs; intended changes are fine.",
    impact: "Some pages look different from the last approved version.",
    recommendation: "Compare the baseline, current and diff images. If the change is intended, the next run uses this one as its baseline.",
    defaultSeverity: "moderate",
  },
  "visual:size-changed": {
    id: "visual:size-changed",
    title: "Page size changed since baseline",
    plainTitle: "Some pages got longer or shorter",
    whatItMeans: "The full-page screenshots of these pages have a different size than in the baseline run, so content was added, removed or moved.",
    whyItMatters: "This is often intended (new content), but can also mean a section disappeared or the layout broke.",
    impact: "Some pages changed length since the last approved version.",
    recommendation: "Check the side-by-side images and confirm the change was intended.",
    defaultSeverity: "minor",
  },
};

function humanizeRule(id: string): string {
  const rule = id.split(":").pop() ?? id;
  const s = rule.replace(/[-_]/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Catalog entry for a rule id, or a readable fallback derived from the id. */
export function ruleInfo(id: string): RuleInfo {
  const known = RULES[id];
  if (known) return known;
  const title = humanizeRule(id);
  return {
    id,
    title,
    plainTitle: title,
    whatItMeans: "",
    whyItMatters: "",
    impact: "",
    recommendation: "",
  };
}
