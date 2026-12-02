// sloptopop.dev: sends the Pricing page's register-interest forms.
// Proprietary, all rights reserved.
//
// POST /api/interest (control plane API v0) takes JSON {email, plan} with
// the header X-Requested-With: sloptopop and answers 202. A plain form post
// can do neither, so the forms' buttons start disabled and this script
// enables them, checks the input, and sends it. No cookies (credentials
// omit), no third parties, no inline code; replies are set as text only.
"use strict";

(() => {
  const PLANS = ["transform", "enterprise"];
  const MAX_EMAIL = 254;
  // One "@", something before it, a dot in the domain, no spaces: the
  // control plane checks the address properly; this catches typing slips.
  const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

  const say = (form, text, kind) => {
    const reply = form.querySelector(".interest__reply");
    if (reply) {
      reply.textContent = text;
      reply.className = "interest__reply interest__reply--" + kind;
    }
  };

  const answer = (status) => {
    if (status === 202) {
      return ["Thanks. Check your inbox: we sent one e-mail to confirm the address.", "sent"];
    }
    if (status === 429) {
      return ["Too many requests from your network. Please try again in a few minutes.", "error"];
    }
    if (status === 400 || status === 422) {
      return ["That address was not accepted. Please check it and try again.", "error"];
    }
    return ["Something went wrong on our side. Please try again later.", "error"];
  };

  const send = async (form) => {
    const input = form.elements.namedItem("email");
    const choice = form.elements.namedItem("plan");
    const email = input ? input.value.trim() : "";
    const plan = choice ? choice.value : "";
    if (!PLANS.includes(plan)) {
      say(form, "This form is out of date. Please reload the page.", "error");
      return;
    }
    if (email.length === 0 || email.length > MAX_EMAIL || !EMAIL.test(email)) {
      say(form, "Please enter a valid e-mail address.", "error");
      if (input) {
        input.focus();
      }
      return;
    }
    const button = form.querySelector("button[type=submit]");
    if (button) {
      button.disabled = true;
    }
    say(form, "Sending…", "pending");
    try {
      const response = await fetch(form.action, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json", "X-Requested-With": "sloptopop" },
        body: JSON.stringify({ email, plan }),
      });
      const [text, kind] = answer(response.status);
      say(form, text, kind);
      if (kind === "sent") {
        form.reset();
      }
    } catch {
      say(form, "Could not reach sloptopop. Check your connection and try again.", "error");
    } finally {
      if (button) {
        button.disabled = false;
      }
    }
  };

  for (const form of document.querySelectorAll("form.interest")) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      send(form);
    });
    for (const button of form.querySelectorAll("button[type=submit]")) {
      button.disabled = false;
    }
  }
})();
