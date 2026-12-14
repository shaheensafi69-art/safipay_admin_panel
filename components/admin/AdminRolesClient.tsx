"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCog,
  X,
} from "lucide-react";
import type { AdminAccountPublic } from "@/lib/admin-auth";
import { formatDateTime, statusPillClasses } from "@/lib/formatters";

const PERMISSION_KEYS: Array<{ key: string; label: string }> = [
  { key: "can_approve_kyc", label: "Approve / Reject KYC" },
  { key: "can_approve_appeals", label: "Approve Address Appeals" },
  { key: "can_manage_cards", label: "Freeze / Close Cards" },
  { key: "can_adjust_wallets", label: "Wallet Credit / Debit" },
  { key: "can_edit_fees", label: "Edit Fees & Business Rules" },
  { key: "can_manage_admins", label: "Manage Admin Accounts" },
  { key: "can_reply_support", label: "Reply Live Support Chat" },
  { key: "can_view_security", label: "Inspect IPs & Device Logs" },
];

const ROLE_PRESETS: Record<string, Record<string, boolean>> = {
  SUPER_ADMIN: {
    can_approve_kyc: true,
    can_approve_appeals: true,
    can_manage_cards: true,
    can_adjust_wallets: true,
    can_edit_fees: true,
    can_manage_admins: true,
    can_reply_support: true,
    can_view_security: true,
  },
  COMPLIANCE_OFFICER: {
    can_approve_kyc: true,
    can_approve_appeals: true,
    can_manage_cards: true,
    can_adjust_wallets: false,
    can_edit_fees: false,
    can_manage_admins: false,
    can_reply_support: true,
    can_view_security: true,
  },
  FINANCE_OPS: {
    can_approve_kyc: false,
    can_approve_appeals: false,
    can_manage_cards: true,
    can_adjust_wallets: true,
    can_edit_fees: true,
    can_manage_admins: false,
    can_reply_support: false,
    can_view_security: true,
  },
  SUPPORT_AGENT: {
    can_approve_kyc: false,
    can_approve_appeals: false,
    can_manage_cards: false,
    can_adjust_wallets: false,
    can_edit_fees: false,
    can_manage_admins: false,
    can_reply_support: true,
    can_view_security: false,
  },
  AUDITOR: {
    can_approve_kyc: false,
    can_approve_appeals: false,
    can_manage_cards: false,
    can_adjust_wallets: false,
    can_edit_fees: false,
    can_manage_admins: false,
    can_reply_support: false,
    can_view_security: true,
  },
};

export function AdminRolesClient() {
  const [admins, setAdmins] = useState<AdminAccountPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<AdminAccountPublic | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Create form state
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState("COMPLIANCE_OFFICER");
  const [newDept, setNewDept] = useState("Compliance & KYC");
  const [newTg, setNewTg] = useState("");
  const [newPerms, setNewPerms] = useState<Record<string, boolean>>(
    ROLE_PRESETS.COMPLIANCE_OFFICER
  );

  // Edit password reset field
  const [editPassword, setEditPassword] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);

  const openCreateModal = () => {
    setNewName("");
    setNewEmail("");
    setNewPassword("");
    setNewRole("COMPLIANCE_OFFICER");
    setNewDept("Compliance & KYC");
    setNewTg("");
    setNewPerms({ ...ROLE_PRESETS.COMPLIANCE_OFFICER });
    setCreateError(null);
    setShowCreate(true);
  };

  const loadAdmins = useCallback(async () => {
    const res = await fetch("/api/admin/admins", { cache: "no-store" });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Failed to load admins");
    return json.admins as AdminAccountPublic[];
  }, []);

  const refreshNow = useCallback(async () => {
    setLoading(true);
    try {
      setAdmins(await loadAdmins());
    } finally {
      setLoading(false);
    }
  }, [loadAdmins]);

  useEffect(() => {
    let active = true;
    loadAdmins()
      .then((list) => {
        if (active) setAdmins(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadAdmins]);

  const handleCreate = async () => {
    setCreateError(null);
    const cleanName = newName.trim();
    const cleanEmail = newEmail.trim().toLowerCase();
    if (!cleanName || !cleanEmail || newPassword.length < 8) {
      setCreateError("Please enter Full Name, a fresh Admin Email, and Password (min 8 chars).");
      return;
    }
    if (admins.some((a) => a.email.trim().toLowerCase() === cleanEmail)) {
      setCreateError(
        `Email "${cleanEmail}" is already registered (${admins.find((a) => a.email.trim().toLowerCase() === cleanEmail)?.fullName}). Clear autofill and enter a new admin email.`
      );
      return;
    }

    setSubmitting(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/admins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: cleanName,
          email: cleanEmail,
          password: newPassword,
          role: newRole,
          department: newDept,
          telegramChatId: newTg,
          permissions: newPerms,
          isActive: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create admin account");
      setToast({
        ok: true,
        msg: `Created individual admin account for ${json.admin.email}`,
      });
      setShowCreate(false);
      setNewName("");
      setNewEmail("");
      setNewPassword("");
      setNewTg("");
      await refreshNow();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to create admin";
      setCreateError(msg);
      setToast({
        ok: false,
        msg,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    setSubmitting(true);
    setToast(null);
    try {
      const res = await fetch("/api/admin/admins", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editing.id,
          fullName: editing.fullName,
          role: editing.role,
          department: editing.department,
          telegramChatId: editing.telegramChatId,
          permissions: editing.permissions,
          isActive: editing.isActive,
          resetPassword: editPassword.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Update failed");
      setToast({
        ok: true,
        msg: `Saved role & permissions for ${json.admin.email}`,
      });
      setEditing(null);
      setEditPassword("");
      await refreshNow();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Save failed",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string, email: string) => {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/admin/admins?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Delete failed");
      setToast({ ok: true, msg: `Removed admin account ${email}` });
      setEditing(null);
      await refreshNow();
    } catch (e) {
      setToast({
        ok: false,
        msg: e instanceof Error ? e.message : "Delete failed",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 pb-10">
      <section className="clay-surface flex flex-wrap items-center justify-between gap-4 rounded-[26px] p-5">
        <div>
          <span className="rounded-full bg-[#eaf3f0] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#278b78]">
            Individual Admin Accounts &amp; RBAC
          </span>
          <h2 className="mt-1 text-lg font-extrabold text-[#172b28]">
            Admin Staff Directory &amp; Role-Based Access Control
          </h2>
          <p className="text-xs text-[#5c706a]">
            Each administrator signs in with their own dedicated account,
            password, granular module permissions, and Telegram alert ID.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={refreshNow}
            disabled={loading}
            className="clay-badge flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-extrabold text-[#173c37]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="clay-primary-pill flex items-center gap-1.5 rounded-2xl px-5 py-2.5 text-xs font-extrabold text-white"
          >
            <Plus className="h-4 w-4" />
            New Admin Account
          </button>
        </div>
      </section>

      {toast && (
        <div
          className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-xs font-bold ${
            toast.ok
              ? "border-[#bde6d3] bg-[#e7f7ef] text-[#1c8559]"
              : "border-[#f5c2c2] bg-[#fdecec] text-[#c93e3e]"
          }`}
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {toast.msg}
          </span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Admin Accounts Grid */}
      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {admins.map((admin) => {
          const activePermCount = Object.values(admin.permissions).filter(Boolean).length;
          return (
            <div
              key={admin.id}
              onClick={() => {
                setEditing({ ...admin });
                setEditPassword("");
              }}
              className="clay-surface cursor-pointer rounded-[26px] p-5 transition hover:-translate-y-0.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="clay-primary-pill flex h-11 w-11 items-center justify-center rounded-2xl text-sm font-extrabold text-white">
                    {admin.fullName.slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <p className="text-sm font-extrabold text-[#172b28]">
                      {admin.fullName}
                    </p>
                    <p className="text-xs font-semibold text-[#5c706a]">
                      {admin.email}
                    </p>
                  </div>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${statusPillClasses(
                    admin.isActive ? "ACTIVE" : "CLOSED"
                  )}`}
                >
                  {admin.isActive ? "ACTIVE" : "DISABLED"}
                </span>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <span className="rounded-xl bg-[#eaf3f0] px-2.5 py-1 text-[10.5px] font-extrabold text-[#173c37]">
                  {admin.role}
                </span>
                <span className="rounded-xl bg-[#f3f8f6] px-2.5 py-1 text-[10.5px] font-bold text-[#5c706a]">
                  {admin.department}
                </span>
                <span className="rounded-xl bg-[#f3f8f6] px-2.5 py-1 font-mono text-[10.5px] font-bold text-[#278b78]">
                  {activePermCount}/{PERMISSION_KEYS.length} Perms
                </span>
              </div>

              <div className="mt-4 space-y-1 border-t border-[#edf2f0] pt-3 text-[11px] text-[#5c706a]">
                <p>
                  Telegram Chat ID:{" "}
                  <span className="font-mono font-bold text-[#172b28]">
                    {admin.telegramChatId || "Not linked"}
                  </span>
                </p>
                <p>
                  Last Login:{" "}
                  {admin.lastLoginAt
                    ? `${formatDateTime(admin.lastLoginAt)} (${admin.lastLoginIp || "—"})`
                    : "Never signed in"}
                </p>
              </div>
            </div>
          );
        })}
      </section>

      {/* Create New Individual Admin Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            onClick={() => setShowCreate(false)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />
          <div className="clay-surface relative z-10 max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[28px] p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-extrabold text-[#172b28]">
                <UserCog className="h-5 w-5 text-[#278b78]" />
                Create Individual Admin Account
              </h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="clay-badge flex h-9 w-9 items-center justify-center rounded-xl"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                handleCreate();
              }}
            >
              {createError && (
                <div className="mb-3 rounded-2xl border border-[#f5c2c2] bg-[#fdecec] px-4 py-2.5 text-xs font-bold text-[#c93e3e]">
                  {createError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  name="staff_fullname_new"
                  autoComplete="off"
                  placeholder="Full Name (e.g. Sara Karimi)"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="clay-inset rounded-2xl px-4 py-2.5 text-xs font-bold text-[#172b28] focus:outline-none"
                />
                <input
                  type="email"
                  name="staff_email_new"
                  autoComplete="off"
                  placeholder="New Admin Email (e.g. compliance@safipay.net)"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="clay-inset rounded-2xl px-4 py-2.5 text-xs font-bold text-[#172b28] focus:outline-none"
                />
                <input
                  type="password"
                  name="staff_password_new"
                  autoComplete="new-password"
                  placeholder="Account Password (min 8 characters)"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="clay-inset rounded-2xl px-4 py-2.5 text-xs font-bold text-[#172b28] focus:outline-none"
                />
              <select
                value={newRole}
                onChange={(e) => {
                  const r = e.target.value;
                  setNewRole(r);
                  if (ROLE_PRESETS[r]) setNewPerms({ ...ROLE_PRESETS[r] });
                }}
                aria-label="Select admin role"
                className="clay-inset rounded-2xl px-4 py-2.5 text-xs font-bold text-[#172b28] focus:outline-none"
              >
                <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                <option value="COMPLIANCE_OFFICER">COMPLIANCE_OFFICER</option>
                <option value="FINANCE_OPS">FINANCE_OPS</option>
                <option value="SUPPORT_AGENT">SUPPORT_AGENT</option>
                <option value="AUDITOR">AUDITOR</option>
              </select>
              <input
                type="text"
                placeholder="Department"
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                className="clay-inset rounded-2xl px-4 py-2.5 text-xs font-bold text-[#172b28] focus:outline-none"
              />
              <input
                type="text"
                placeholder="Telegram Chat ID (optional)"
                value={newTg}
                onChange={(e) => setNewTg(e.target.value)}
                className="clay-inset rounded-2xl px-4 py-2.5 font-mono text-xs font-bold text-[#172b28] focus:outline-none"
              />
            </div>

            <p className="mt-4 mb-2 text-xs font-extrabold text-[#173c37]">
              Granular Module Permissions
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {PERMISSION_KEYS.map((p) => (
                <label
                  key={p.key}
                  className="clay-inset flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-[#172b28]"
                >
                  <span>{p.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(newPerms[p.key])}
                    onChange={(e) =>
                      setNewPerms({ ...newPerms, [p.key]: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#278b78]"
                  />
                </label>
              ))}
            </div>

              <div className="mt-5 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="clay-badge rounded-2xl px-4 py-2.5 text-xs font-bold text-[#5c706a]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="clay-primary-pill rounded-2xl px-6 py-2.5 text-xs font-extrabold text-white"
                >
                  Create &amp; Persist Admin
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Existing Admin Account Drawer */}
      {editing && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            onClick={() => setEditing(null)}
            className="fixed inset-0 bg-[#173c37]/40 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 flex h-full w-full max-w-xl flex-col bg-[#f7f9f8] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#e4ece8] bg-white px-6 py-4">
              <div>
                <h3 className="flex items-center gap-2 text-lg font-extrabold text-[#172b28]">
                  <ShieldCheck className="h-5 w-5 text-[#278b78]" />
                  Edit Admin • {editing.fullName}
                </h3>
                <p className="text-xs text-[#5c706a]">{editing.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="clay-badge flex h-10 w-10 items-center justify-center rounded-xl"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="safi-scroll flex-1 space-y-4 overflow-y-auto p-6 text-xs">
              <div className="clay-surface space-y-3 rounded-[24px] p-5">
                <label className="block font-bold text-[#172b28]">Full Name</label>
                <input
                  type="text"
                  value={editing.fullName}
                  onChange={(e) =>
                    setEditing({ ...editing, fullName: e.target.value })
                  }
                  className="clay-inset w-full rounded-2xl px-4 py-2.5 font-bold"
                />

                <label className="block font-bold text-[#172b28]">Role</label>
                <select
                  value={editing.role}
                  onChange={(e) => {
                    const r = e.target.value;
                    setEditing({
                      ...editing,
                      role: r,
                      permissions: ROLE_PRESETS[r]
                        ? { ...ROLE_PRESETS[r] }
                        : editing.permissions,
                    });
                  }}
                  aria-label="Edit role"
                  className="clay-inset w-full rounded-2xl px-4 py-2.5 font-bold"
                >
                  <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                  <option value="COMPLIANCE_OFFICER">COMPLIANCE_OFFICER</option>
                  <option value="FINANCE_OPS">FINANCE_OPS</option>
                  <option value="SUPPORT_AGENT">SUPPORT_AGENT</option>
                  <option value="AUDITOR">AUDITOR</option>
                </select>

                <label className="block font-bold text-[#172b28]">Department</label>
                <input
                  type="text"
                  value={editing.department}
                  onChange={(e) =>
                    setEditing({ ...editing, department: e.target.value })
                  }
                  className="clay-inset w-full rounded-2xl px-4 py-2.5 font-bold"
                />

                <label className="block font-bold text-[#172b28]">
                  Telegram Notification Chat ID
                </label>
                <input
                  type="text"
                  value={editing.telegramChatId}
                  onChange={(e) =>
                    setEditing({ ...editing, telegramChatId: e.target.value })
                  }
                  className="clay-inset w-full rounded-2xl px-4 py-2.5 font-mono font-bold"
                />

                <label className="clay-inset flex items-center justify-between rounded-2xl px-4 py-3 font-bold">
                  <span>Account Active (Can Sign In)</span>
                  <input
                    type="checkbox"
                    checked={editing.isActive}
                    onChange={(e) =>
                      setEditing({ ...editing, isActive: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#278b78]"
                  />
                </label>
              </div>

              <div className="clay-surface space-y-2 rounded-[24px] p-5">
                <p className="font-extrabold text-[#173c37]">Permissions Matrix</p>
                {PERMISSION_KEYS.map((p) => (
                  <label
                    key={p.key}
                    className="clay-inset flex items-center justify-between rounded-xl px-3.5 py-2.5 font-semibold"
                  >
                    <span>{p.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(editing.permissions[p.key])}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          permissions: {
                            ...editing.permissions,
                            [p.key]: e.target.checked,
                          },
                        })
                      }
                      className="h-4 w-4 accent-[#278b78]"
                    />
                  </label>
                ))}
              </div>

              <div className="clay-surface space-y-2 rounded-[24px] p-5">
                <p className="flex items-center gap-1.5 font-extrabold text-[#173c37]">
                  <KeyRound className="h-4 w-4 text-[#278b78]" />
                  Reset Individual Password (Optional)
                </p>
                <input
                  type="password"
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="Leave blank to keep existing password"
                  className="clay-inset w-full rounded-2xl px-4 py-2.5 font-bold"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleDelete(editing.id, editing.email)}
                  className="flex items-center gap-1.5 rounded-2xl bg-[#fdecec] px-4 py-3 font-extrabold text-[#c93e3e]"
                >
                  <Trash2 className="h-4 w-4" /> Delete Admin
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSaveEdit}
                  className="clay-primary-pill rounded-2xl px-6 py-3 font-extrabold text-white"
                >
                  Save Changes to DB
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
