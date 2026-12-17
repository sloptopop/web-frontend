// sloptopop.dev: sends the register-interest forms.
// Proprietary, all rights reserved.
//
// POST /api/interest (control plane API v0) takes JSON {email, plan,
// interests, standards} with the header X-Requested-With: sloptopop and
// answers 202. The last two are Enterprise's questions; standards count only
// while Compliance is ticked. A plain form post can do neither, so the forms'
// buttons start disabled and this script enables them, checks the input, and
// sends it to this site itself. No third parties, no inline code;
// replies are set as text only. The 202 carries {email}, the address as the
// control plane keeps it: the form and its lead line are then hidden and the
// box's confirmation names that address and takes the focus. It stays until
// the page is reloaded. A refusal keeps the form and the typed address.
"use strict";

(() => {
  const PLANS = ["transform", "enterprise"];
  const NAMES = { transform: "Transform", enterprise: "Enterprise" };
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

  // The address the control plane kept, from its 202; an answer without
  // one (an older control plane) falls back to the typed address, put the
  // way it is kept (trimmed, lowercase).
  const kept = async (response, typed) => {
    try {
      const body = await response.json();
      if (body && typeof body.email === "string" && body.email.length > 0) {
        return body.email;
      }
    } catch {
      // No JSON body: the typed address below.
    }
    return typed.toLowerCase();
  };

  // Hides the form and its lead line, names the address in the box's
  // confirmation and moves the focus there (it is a status region too).
  const done = (form, plan, email) => {
    const box = form.closest(".interest-box");
    const confirmation = box ? box.querySelector(".interest__done") : null;
    const text = "Thank you! We will e-mail you at " + email + " when " + NAMES[plan] + " opens.";
    if (!confirmation) {
      say(form, text, "sent");
      form.reset();
      return;
    }
    const lead = box.querySelector(".interest-box__lead");
    if (lead) {
      lead.hidden = true;
    }
    say(form, "", "sent");
    form.reset();
    form.hidden = true;
    confirmation.textContent = text;
    confirmation.focus();
  };

  const answer = (status) => {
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
      if (response.status === 202) {
        done(form, plan, await kept(response, email));
        return;
      }
      const [text, kind] = answer(response.status);
      say(form, text, kind);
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
