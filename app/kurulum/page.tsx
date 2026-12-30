"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Card, Input, Label } from "@/app/components/ui";
import { useStore } from "@/app/lib/store";

export default function SetupPage() {
  const { user, hydrated, needsSetup, loadError, setupAdmin } = useStore();
  const router = useRouter();
  const [form, setForm] = useState({ code: "", name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    if (user) router.replace(user.role === "admin" ? "/yonetim" : "/daire");
    else if (!needsSetup) router.replace("/login");
  }, [hydrated, user, needsSetup, router]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = await setupAdmin(form);
    setError(result.ok ? null : (result.error ?? "Kurulum tamamlanamadı."));
  };

  const fields = [
    { key: "code", label: "Kurulum kodu", type: "password", auto: "off", hint: "Vercel'deki SETUP_CODE" },
    { key: "name", label: "Ad soyad", type: "text", auto: "name", hint: undefined },
    { key: "email", label: "E-posta", type: "email", auto: "email", hint: undefined },
    { key: "password", label: "Şifre", type: "password", auto: "new-password", hint: "En az 8 karakter" },
  ] as const;

  return (
    <div className="flex min-h-dvh items-center justify-center px-5 py-10">
      <Card className="w-full max-w-md">
        <h1 className="text-xl font-bold text-slate-900">İlk yönetici hesabı</h1>
        <p className="mt-1 text-[16px] text-slate-500">
          Bu sayfa bir kez kullanılır. Hesap açılınca kapanır.
        </p>
        <form onSubmit={submit} className="mt-5 space-y-4">
          {fields.map((field) => (
            <div key={field.key}>
              <Label htmlFor={field.key} hint={field.hint}>
                {field.label}
              </Label>
              <Input
                id={field.key}
                type={field.type}
                autoComplete={field.auto}
                value={form[field.key]}
                onChange={(event) => setForm({ ...form, [field.key]: event.target.value })}
                required
              />
            </div>
          ))}
          {error ?? loadError ? (
            <p className="rounded-xl bg-red-50 px-3 py-2.5 text-[14px] font-medium text-red-600 ring-1 ring-red-100">
              {error ?? loadError}
            </p>
          ) : null}
          <Button type="submit" variant="blue" className="w-full">
            Hesabı Oluştur
          </Button>
        </form>
      </Card>
    </div>
  );
}
