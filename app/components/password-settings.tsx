"use client";

import { useState, type FormEvent } from "react";
import { Check, KeyRound } from "lucide-react";
import { Button, Card, Input, Label } from "./ui";
import { useStore } from "@/app/lib/store";

export function PasswordSettings() {
  const { changePassword } = useStore();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaved(false);
    if (newPassword !== confirm) {
      setError("Yeni şifreler eşleşmiyor.");
      return;
    }
    const result = await changePassword({ currentPassword, newPassword });
    if (!result.ok) {
      setError(result.error ?? "Şifre değiştirilemedi.");
      return;
    }
    setError(null);
    setSaved(true);
    setCurrentPassword("");
    setNewPassword("");
    setConfirm("");
  };

  const fields = [
    { id: "current-password", label: "Mevcut şifre", value: currentPassword, set: setCurrentPassword, auto: "current-password" },
    { id: "new-password", label: "Yeni şifre", value: newPassword, set: setNewPassword, auto: "new-password" },
    { id: "confirm-password", label: "Yeni şifre (tekrar)", value: confirm, set: setConfirm, auto: "new-password" },
  ];

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4">
        <p className="flex items-center gap-2 text-[16px] font-bold text-slate-900">
          <KeyRound className="h-4 w-4 text-slate-500" />
          Şifre Değiştir
        </p>
        {fields.map((field) => (
          <div key={field.id}>
            <Label htmlFor={field.id}>{field.label}</Label>
            <Input
              id={field.id}
              type="password"
              value={field.value}
              onChange={(event) => field.set(event.target.value)}
              autoComplete={field.auto}
              required
            />
          </div>
        ))}
        {error ? (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-[13.5px] font-medium text-red-600 ring-1 ring-red-100">
            {error}
          </p>
        ) : null}
        {saved ? (
          <p className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-[13.5px] font-medium text-emerald-700 ring-1 ring-emerald-100">
            <Check className="h-3.5 w-3.5" />
            Şifreniz değişti. Diğer cihazlardaki oturumlarınız kapatıldı.
          </p>
        ) : null}
        <Button type="submit" variant="blue" className="w-full">
          Şifreyi Değiştir
        </Button>
      </form>
    </Card>
  );
}
