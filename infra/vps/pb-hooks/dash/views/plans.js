/**
 * Plans: how much one account may keep in the cloud, and who is on what.
 *
 * Every account is on one plan. An account that names none, or names a plan
 * that is gone, is on the default plan, and new accounts start there. A plan
 * holds three limits, read by the cloud project routes (060_projects.pb.js
 * through `planFor` in lib/openscreengen.js): projects per account, storage per
 * account, and the size of one project. 0 is no limit.
 *
 * Every write goes through `POST /api/openscreengen/dash/plans`
 * (105_plans.pb.js), which keeps exactly one default, refuses to delete it, and
 * moves a deleted plan's accounts to the default first. Each one is confirmed
 * with the limits before and after, and recorded in `mod_log` by the route.
 *
 * Moving one account to another plan is on that account's drawer in Accounts
 * (views/accountDetail.js), where the operator already is when they decide it.
 */

import * as pb from '../pb.js';
import { esc, n, bytes, chip, toast, emptyState, errorState, skeleton, confirmAction, newRef, openDrawer, closeDrawer } from '../ui.js';

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** A limit as people read it: a count, a size, or "No limit" for 0. */
export function countText(value) {
  const count = Number(value) || 0;
  return count > 0 ? n(count) : 'No limit';
}

export function sizeText(value) {
  const size = Number(value) || 0;
  return size > 0 ? bytes(size) : 'No limit';
}

/** One line for a confirm: the three limits of a plan. The account drawer uses these three too. */
export function limitsLine(plan) {
  const projects = countText(plan.projects);
  const storage = sizeText(plan.storage_bytes);
  const projectSize = sizeText(plan.project_bytes);
  return [
    projects === 'No limit' ? 'Unlimited cloud projects' : `Up to ${projects} cloud ${Number(plan.projects) === 1 ? 'project' : 'projects'}`,
    storage === 'No limit' ? 'unlimited storage' : `${storage} total storage`,
    projectSize === 'No limit' ? 'no size limit per project' : `${projectSize} per project`,
  ].join(', ');
}

/** The server's notes start in lower case, as they read in `mod_log`. A toast starts with a capital. */
export function sentence(text) {
  const value = String(text || '');
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}

/** A byte count as a number and a unit for the form: whole gigabytes, else megabytes. */
function sizeParts(value) {
  const size = Number(value) || 0;
  if (size >= GB && size % GB === 0) return { amount: size / GB, unit: 'GB' };
  return { amount: Math.round((size / MB) * 100) / 100, unit: 'MB' };
}

export async function render(root) {
  let alive = true;
  let mark = null;
  const isLive = () => alive && !!mark && mark.isConnected && !!pb.auth.token;

  const state = { plans: [], unplanned: 0, fallback: null, loaded: false };

  root.innerHTML = `
    <div class="page-head">
      <div>
        <h2>Plans</h2>
        <div class="sub">Set how many projects each account can save in the cloud and how much space they can use</div>
      </div>
      <div class="page-tools">
        <span class="muted tiny" data-plan-count role="status"></span>
        <button class="btn btn-sm" type="button" data-plan-reload>Refresh</button>
        <button class="btn btn-sm btn-primary" type="button" data-plan-new>Add plan</button>
      </div>
    </div>

    <div class="stack">
      <div class="card">
        <div class="card-body">
          <p class="tiny dim">
            New accounts start on the default plan. To give someone a different plan, open their account in Accounts.
          </p>
          <p class="tiny dim">
            New limits apply the next time someone saves or uploads. People keep their saved work if a limit drops.
            If they're over a limit, they need to free up space before adding more. Plan changes appear in the moderation log.
          </p>
          <p class="tiny dim" data-plan-fallback></p>
        </div>
      </div>

      <div data-plan-body>${skeleton('cards', 3)}</div>
    </div>`;

  mark = root.firstElementChild;
  const body = root.querySelector('[data-plan-body]');
  const countEl = root.querySelector('[data-plan-count]');
  const fallbackEl = root.querySelector('[data-plan-fallback]');

  /** Fetch and draw. Answers whether the plans on the page are now the box's. */
  async function load(isRefetch) {
    if (isRefetch) body.classList.add('is-stale');
    else body.innerHTML = skeleton('cards', 3);
    try {
      const data = await pb.plans();
      if (!isLive()) return false;
      state.plans = Array.isArray(data?.plans) ? data.plans : [];
      state.unplanned = Number(data?.unplanned) || 0;
      state.fallback = data?.fallback || null;
      state.loaded = true;
      draw();
      return true;
    } catch (err) {
      if (!isLive()) return false;
      body.innerHTML = errorState('Could not load plans', err);
      countEl.textContent = '';
      return false;
    } finally {
      body.classList.remove('is-stale');
    }
  }

  /**
   * One plan as the box has it now. Each confirm counts accounts, and an
   * account moved in a drawer opened over this page leaves the cards behind,
   * so the plans are read again first. Null when that read fails or the plan
   * is gone, and the action then stops.
   */
  async function fresh(id) {
    if (!(await load(true))) return null;
    const plan = state.plans.find((item) => item.id === id) || null;
    if (!plan) toast('This plan is no longer available', 'bad');
    return plan;
  }

  const defaultPlan = () => state.plans.find((plan) => plan.is_default) || null;

  function draw() {
    const fallback = state.fallback;
    fallbackEl.textContent = fallback
      ? `When plans are unavailable, accounts use the limits under Cloud projects in Settings. ${limitsLine(fallback)}.`
      : '';

    if (!state.plans.length) {
      countEl.textContent = '';
      body.innerHTML = emptyState(
        'No plans yet',
        'Accounts use the cloud project limits in Settings. Select Add plan to set limits here'
      );
      return;
    }

    const total = state.plans.reduce((sum, plan) => sum + (Number(plan.accounts) || 0), 0) + state.unplanned;
    countEl.textContent = `${n(state.plans.length)} ${state.plans.length === 1 ? 'plan' : 'plans'}, ${n(total)} ${total === 1 ? 'account' : 'accounts'}`;
    body.innerHTML = `<div class="grid grid-3">${state.plans.map(planCard).join('')}</div>`;
  }

  function planCard(plan) {
    const isDefault = !!plan.is_default;
    const named = Number(plan.accounts) || 0;
    const accounts = isDefault ? named + state.unplanned : named;
    const accountsNote = isDefault && state.unplanned
      ? `${n(accounts)} total, ${n(state.unplanned)} without an assigned plan`
      : n(accounts);

    return `<div class="card plan-card" data-plan="${esc(plan.id)}">
      <div class="card-head">
        <div class="identity-text">
          <div class="strong">${esc(plan.name)}</div>
          <div class="muted tiny mono">${esc(plan.key)}</div>
        </div>
        <span class="spacer"></span>
        ${isDefault ? chip('Default', 'accent') : ''}
      </div>
      <div class="card-body">
        <dl class="kv">
          <dt>Projects per account</dt><dd class="strong">${esc(countText(plan.projects))}</dd>
          <dt>Total storage per account</dt><dd class="strong">${esc(sizeText(plan.storage_bytes))}</dd>
          <dt>Size per project</dt><dd class="strong">${esc(sizeText(plan.project_bytes))}</dd>
          <dt>Accounts</dt><dd>${esc(accountsNote)}</dd>
        </dl>
        ${plan.note ? `<p class="muted tiny">${esc(plan.note)}</p>` : ''}
        <div class="btn-row">
          <button class="btn btn-sm" type="button" data-plan-edit="${esc(plan.id)}">Edit</button>
          ${isDefault ? '' : `<button class="btn btn-sm" type="button" data-plan-default="${esc(plan.id)}">Make default</button>`}
          ${
            isDefault
              ? '<button class="btn btn-sm btn-danger" type="button" disabled title="Make another plan the default first">Delete</button>'
              : `<button class="btn btn-sm btn-danger" type="button" data-plan-delete="${esc(plan.id)}">Delete</button>`
          }
        </div>
      </div>
    </div>`;
  }

  // ------------------------------------------------------------ writing ---

  async function send(payload, done) {
    try {
      const answer = await pb.planAction(payload);
      if (!alive) return false;
      toast(done(answer), 'good');
      await load(true);
      return true;
    } catch (err) {
      if (!alive) return false;
      toast(err.message || 'Could not change the plan. Try again', 'bad');
      return false;
    }
  }

  async function makeDefault(id) {
    const plan = await fresh(id);
    if (!plan || !isLive()) return;
    const current = defaultPlan();
    const moving = state.unplanned;
    const ok = await confirmAction({
      title: `Make ${plan.name} the default plan?`,
      confirmLabel: 'Make default',
      from: current ? `${current.name}. ${limitsLine(current)}` : 'No default plan selected',
      to: `${plan.name}. ${limitsLine(plan)}`,
      body:
        `<p>New accounts start on ${esc(plan.name)}. ` +
        `<strong>${esc(n(moving))} existing ${moving === 1 ? 'account' : 'accounts'} without an assigned plan</strong> will also use ${esc(plan.name)}.</p>`,
    });
    if (!ok) return;
    await send({ action: 'default', id: plan.id, ref: newRef() }, () => `${plan.name} is the default`);
  }

  async function remove(id) {
    const plan = await fresh(id);
    if (!plan || !isLive()) return;
    const current = defaultPlan();
    const count = Number(plan.accounts) || 0;
    const ok = await confirmAction({
      title: `Delete ${plan.name}?`,
      danger: true,
      confirmLabel: 'Delete plan',
      body: count
        ? `<p><strong>${esc(n(count))} ${count === 1 ? 'account' : 'accounts'}</strong> will move to ${esc(current ? current.name : 'the default plan')} and use that plan's limits.</p>`
        : '<p>There are no accounts assigned to this plan.</p>',
    });
    if (!ok) return;
    await send({ action: 'delete', id: plan.id, ref: newRef() }, (answer) => (answer?.note ? `${plan.name} ${answer.note}` : `${plan.name} deleted`));
  }

  // ------------------------------------------------------------ the form ---

  function openForm(id) {
    const plan = id ? state.plans.find((item) => item.id === id) : null;
    if (id && !plan) return;
    const storage = sizeParts(plan ? plan.storage_bytes : GB);
    const project = sizeParts(plan ? plan.project_bytes : 256 * MB);
    const projects = plan ? Number(plan.projects) || 0 : 5;

    const unitSelect = (name, unit, label) =>
      `<select data-form-unit="${name}" aria-label="${esc(label)}">
        <option value="MB"${unit === 'MB' ? ' selected' : ''}>MB</option>
        <option value="GB"${unit === 'GB' ? ' selected' : ''}>GB</option>
      </select>`;

    const drawer = openDrawer(
      `<div class="drawer-head">
        <div>
          <h3>${plan ? `Edit ${esc(plan.name)}` : 'Add plan'}</h3>
        </div>
        <span class="spacer"></span>
        <button class="icon-btn" type="button" data-close aria-label="Close">✕</button>
      </div>
      <div class="drawer-body">
        <form data-plan-form novalidate>
          <label class="field"><span>Name</span>
            <input type="text" data-form="name" maxlength="40" value="${esc(plan ? plan.name : '')}" placeholder="Premium" />
          </label>
          <label class="field"><span>Plan ID</span>
            <input type="text" class="mono" data-form="key" maxlength="32" value="${esc(plan ? plan.key : '')}"
              placeholder="premium" spellcheck="false" autocapitalize="off" autocomplete="off" />
          </label>
          <p class="muted tiny">Use lowercase letters, numbers and hyphens. The dashboard fills this in from the name for new plans</p>

          <div class="field"><span>Projects per account</span>
            <div class="plan-limit">
              <input type="number" data-form="projects" min="1" step="1" value="${projects > 0 ? projects : ''}" aria-label="Projects per account" />
              <label class="check-inline"><input type="checkbox" data-form-none="projects"${projects > 0 ? '' : ' checked'} /> No limit</label>
            </div>
          </div>

          <div class="field"><span>Total storage per account</span>
            <div class="plan-limit">
              <input type="number" data-form="storage" min="0.01" step="any" value="${plan && !plan.storage_bytes ? '' : storage.amount}" aria-label="Total storage per account" />
              ${unitSelect('storage', storage.unit, 'Total storage unit')}
              <label class="check-inline"><input type="checkbox" data-form-none="storage"${plan && !plan.storage_bytes ? ' checked' : ''} /> No limit</label>
            </div>
          </div>

          <div class="field"><span>Size per project</span>
            <div class="plan-limit">
              <input type="number" data-form="project" min="0.01" step="any" value="${plan && !plan.project_bytes ? '' : project.amount}" aria-label="Size per project" />
              ${unitSelect('project', project.unit, 'Project size unit')}
              <label class="check-inline"><input type="checkbox" data-form-none="project"${plan && !plan.project_bytes ? ' checked' : ''} /> No limit</label>
            </div>
          </div>

          <label class="field"><span>Note (optional)</span>
            <textarea class="plan-note" data-form="note" maxlength="500" rows="3" placeholder="Who this plan is for">${esc(plan ? plan.note : '')}</textarea>
          </label>

          <p class="modal-error" data-form-error role="alert" hidden></p>
          <div class="btn-row">
            <button class="btn btn-primary" type="submit">${plan ? 'Save changes' : 'Add plan'}</button>
            <button class="btn" type="button" data-close>Cancel</button>
          </div>
        </form>
      </div>`,
      plan ? `Edit ${plan.name}` : 'Add plan'
    );
    if (!drawer) return;

    const form = drawer.querySelector('[data-plan-form]');
    const errorEl = drawer.querySelector('[data-form-error]');
    const field = (name) => drawer.querySelector(`[data-form="${name}"]`);

    // A ticked No limit empties and switches off the number beside it.
    const syncNone = () => {
      for (const box of drawer.querySelectorAll('[data-form-none]')) {
        const name = box.dataset.formNone;
        const input = field(name);
        if (input) input.disabled = box.checked;
        const unit = drawer.querySelector(`[data-form-unit="${name}"]`);
        if (unit) unit.disabled = box.checked;
      }
    };
    // On the form, not the drawer: the drawer element outlives this form.
    form.addEventListener('change', (ev) => {
      if (ev.target.closest('[data-form-none]')) syncNone();
    });
    syncNone();

    // A new plan's key follows its name until somebody types a key.
    const keyInput = field('key');
    let keyTouched = !!plan;
    keyInput.addEventListener('input', () => {
      keyTouched = true;
    });
    field('name').addEventListener('input', () => {
      if (keyTouched) return;
      keyInput.value = field('name')
        .value.toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);
    });

    const fail = (message, target) => {
      errorEl.textContent = message;
      errorEl.hidden = false;
      if (target) target.focus();
      return null;
    };

    const readSize = (name, label) => {
      if (drawer.querySelector(`[data-form-none="${name}"]`).checked) return 0;
      const input = field(name);
      const amount = Number(input.value);
      if (!input.value.trim() || !isFinite(amount) || amount <= 0) {
        return fail(`For ${label}, enter a number above 0 or select No limit`, input);
      }
      const unit = drawer.querySelector(`[data-form-unit="${name}"]`).value === 'GB' ? GB : MB;
      return Math.round(amount * unit);
    };

    const read = () => {
      errorEl.hidden = true;
      const name = field('name').value.trim();
      if (!name) return fail('Give the plan a name', field('name'));
      const key = field('key').value.trim();
      if (!/^[a-z0-9][a-z0-9-]*$/.test(key)) {
        return fail('Start the plan ID with a lowercase letter or number. Use only lowercase letters, numbers and hyphens', field('key'));
      }
      let projectsValue = 0;
      if (!drawer.querySelector('[data-form-none="projects"]').checked) {
        const input = field('projects');
        projectsValue = Number(input.value);
        if (!input.value.trim() || !Number.isInteger(projectsValue) || projectsValue < 1) {
          return fail('Enter a whole number of projects from 1 up, or select No limit', input);
        }
      }
      const storageValue = readSize('storage', 'total storage per account');
      if (storageValue === null) return null;
      const projectValue = readSize('project', 'size per project');
      if (projectValue === null) return null;
      return {
        name,
        key,
        projects: projectsValue,
        storage_bytes: storageValue,
        project_bytes: projectValue,
        note: field('note').value.trim(),
      };
    };

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      const next = read();
      if (!next) return;
      submit.disabled = true;
      const unlock = () => {
        if (drawer.isConnected) submit.disabled = false;
      };

      // The limits and the count as the box has them now, not as the form opened on.
      const latest = plan ? await fresh(plan.id) : null;
      if ((plan && !latest) || !drawer.isConnected) return unlock();
      const held = latest ? (Number(latest.accounts) || 0) + (latest.is_default ? state.unplanned : 0) : 0;
      const ok = await confirmAction({
        title: latest ? `Save changes to ${latest.name}?` : `Add ${next.name}?`,
        confirmLabel: latest ? 'Save changes' : 'Add plan',
        from: latest ? `${latest.name}. ${limitsLine(latest)}` : 'New plan',
        to: `${next.name}. ${limitsLine(next)}`,
        body: latest
          ? `<p>${esc(n(held))} ${held === 1 ? 'account' : 'accounts'} will use these limits the next time they save or upload.</p>`
          : state.plans.length
            ? '<p>To move someone to this plan, open their account in Accounts.</p>'
            : '<p>Accounts will use these limits the next time they save or upload.</p>',
      });
      if (!ok) return unlock();

      const payload = Object.assign({ action: plan ? 'update' : 'create', ref: newRef() }, next, plan ? { id: plan.id } : {});
      const done = await send(payload, () => (plan ? `${next.name} saved` : `${next.name} added`));
      if (done) closeDrawer();
      else unlock();
    });
  }

  // ------------------------------------------------------------ wiring ---

  const onClick = (ev) => {
    const target = ev.target.closest('[data-plan-reload], [data-plan-new], [data-plan-edit], [data-plan-default], [data-plan-delete]');
    if (!target || !root.contains(target)) return;
    if (target.matches('[data-plan-reload]')) load(true);
    else if (target.matches('[data-plan-new]')) openForm(null);
    else if (target.matches('[data-plan-edit]')) openForm(target.dataset.planEdit);
    else if (target.matches('[data-plan-default]')) makeDefault(target.dataset.planDefault);
    else if (target.matches('[data-plan-delete]')) remove(target.dataset.planDelete);
  };

  // The router leaves this page as it was under a drawer, and moving an account
  // in its drawer changes the counts on these cards, so they are read again
  // whenever a drawer closes, the plan form's included.
  const onDrawerClose = () => {
    if (isLive()) load(true);
  };

  root.addEventListener('click', onClick);
  document.addEventListener('dash:drawer-close', onDrawerClose);
  await load(false);

  return () => {
    alive = false;
    root.removeEventListener('click', onClick);
    document.removeEventListener('dash:drawer-close', onDrawerClose);
  };
}
