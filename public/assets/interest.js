// sloptopop.dev: sends the register-interest forms.
// Proprietary, all rights reserved.
//
// POST /api/interest (control plane API v0) takes JSON {email, plan,
// interests, standards} with the header X-Requested-With: sloptopop and
// answers 202. The last two are Enterprise's questions; standards count only
// while Compliance is ticked. A plain form post can do neither, so the forms'
// buttons start disabled and this script enables them, checks the input, and
// sends it to this site itself. No third parties, no inline code;
// replies are set as text only.
"use strict";

(() => {
  const PLANS = ["transform", "enterprise"];
  const MAX_EMAIL = 254;
  const MAX_STANDARDS = 20;
  // Without an answer by then the form says so instead of waiting for ever.
  const TIMEOUT_MS = 15000;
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
      return ["Thank you! We will let you know when it opens.", "sent"];
    }
    if (status === 429) {
      return ["Too many requests from your network. Please try again later.", "error"];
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
    const data = new FormData(form);
    const interests = data.getAll("interests");
    const standards = interests.includes("compliance") ? data.getAll("standards") : [];
    if (standards.length > MAX_STANDARDS) {
      say(form, "Please pick at most " + MAX_STANDARDS + " standards.", "error");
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
        mode: "same-origin",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json", "X-Requested-With": "sloptopop" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({ email, plan, interests, standards }),
      });
      const [text, kind] = answer(response.status);
      say(form, text, kind);
      if (kind === "sent") {
        form.reset();
      }
    } catch {
      say(form, "Could not reach sloptopop. Please try again in a few minutes.", "error");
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
