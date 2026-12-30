"use client";

import { useState } from "react";
import {
  CheckCircle2,
  CreditCard,
  Receipt,
  Wallet,
} from "lucide-react";
import { useStore } from "@/app/lib/store";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Label,
  Modal,
  Segmented,
  Select,
  cn,
} from "@/app/components/ui";
import {
  currency,
  formatDate,
  paymentStatusMeta,
} from "@/app/lib/selectors";

type Filter = "all" | "unpaid" | "paid";

const METHODS = ["Havale / EFT", "Nakit", "Diğer"];

export default function DairePaymentsPage() {
  const { data, user, reportPayment } = useStore();
  const [filter, setFilter] = useState<Filter>("all");
  const [payId, setPayId] = useState<string | null>(null);
  const [method, setMethod] = useState<string>(METHODS[0]);
  const [reported, setReported] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;

  const apartment = data.apartments.find((item) => item.id === user.apartmentId);
  const payments = data.payments
    .filter((payment) => payment.apartmentId === apartment?.id)
    .sort((a, b) => new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime());
  const unpaid = payments.filter((payment) => payment.status !== "paid");
  const paidPayments = payments.filter((payment) => payment.status === "paid");
  const nextUnpaid = unpaid.filter((payment) => !payment.reportedAt).at(-1);
  const unpaidTotal = unpaid.reduce((sum, payment) => sum + payment.amount, 0);
  const paidTotal = paidPayments.reduce((sum, payment) => sum + payment.amount, 0);

  const filtered =
    filter === "all"
      ? payments
      : filter === "paid"
        ? paidPayments
        : unpaid;

  const selected = payments.find((payment) => payment.id === payId) ?? null;

  const closeModal = () => {
    setPayId(null);
    setMethod(METHODS[0]);
    setReported(false);
    setError(null);
  };

  const submitReport = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;
    const result = await reportPayment(selected.id, method);
    if (!result.ok) {
      setError(result.error ?? "Bildirim gönderilemedi.");
      return;
    }
    setError(null);
    setReported(true);
  };

  const filters: Array<{ value: Filter; label: string; count: number }> = [
    { value: "all", label: "Tümü", count: payments.length },
    { value: "unpaid", label: "Bekleyen", count: unpaid.length },
    { value: "paid", label: "Ödenen", count: paidPayments.length },
  ];

  return (
    <div className="space-y-5">
      <section className="relative overflow-hidden hero-soft p-6">
        <div className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-white/10 blur-2xl" />
        <p className="text-[14px] font-medium text-emerald-100">Toplam Bekleyen</p>
        <p className="mt-1 text-3xl font-bold tracking-tight">{currency(unpaidTotal)}</p>
        <p className="mt-1 text-[13.5px] text-emerald-100">
          {unpaid.length} bekleyen ödeme · Toplam ödenen {currency(paidTotal)}
        </p>
        {nextUnpaid ? (
          <Button
            onClick={() => setPayId(nextUnpaid.id)}
            className="mt-4 bg-white text-emerald-700 hover:bg-emerald-50"
            size="sm"
          >
            <CreditCard className="h-4 w-4" />
            Ödeme Bildir
          </Button>
        ) : (
          <div className="mt-4 inline-flex items-center gap-2 rounded-xl bg-white/15 px-3 py-2 text-[13.5px] font-semibold ring-1 ring-white/20">
            <CheckCircle2 className="h-4 w-4" />
            {unpaid.length > 0 ? "Bildiriminiz yönetim onayında" : "Tüm ödemeleriniz tamamlandı"}
          </div>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3">
        <Card className="p-4">
          <p className="text-[13.5px] font-medium text-slate-500">Bekleyen</p>
          <p className="mt-1 text-lg font-bold text-slate-900">{currency(unpaidTotal)}</p>
          <p className="text-[12.5px] text-slate-400">{unpaid.length} adet ödeme</p>
        </Card>
        <Card className="p-4">
          <p className="text-[13.5px] font-medium text-slate-500">Ödenen</p>
          <p className="mt-1 text-lg font-bold text-emerald-600">{currency(paidTotal)}</p>
          <p className="text-[12.5px] text-slate-400">{paidPayments.length} adet ödeme</p>
        </Card>
      </div>

      <Segmented options={filters} value={filter} onChange={setFilter} />

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Receipt className="h-5 w-5" />}
          title="Ödeme kaydı bulunamadı"
          description="Bu filtrede gösterilecek aidat kaydı yok."
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((payment) => {
            const meta = paymentStatusMeta[payment.status];
            return (
              <Card key={payment.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span
                      className={cn(
                        "flex h-10 w-10 items-center justify-center rounded-xl",
                        payment.status === "paid"
                          ? "bg-emerald-50 text-emerald-600"
                          : payment.status === "overdue"
                            ? "bg-red-50 text-red-600"
                            : "bg-amber-50 text-amber-600"
                      )}
                    >
                      <Wallet className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-[16px] font-semibold text-slate-800">
                        {payment.period} Aidatı
                      </p>
                      <p className="mt-0.5 text-[13.5px] text-slate-500">
                        Son ödeme: {formatDate(payment.dueDate)}
                      </p>
                      {payment.paidAt ? (
                        <p className="text-[12.5px] text-emerald-600">
                          Ödendi: {formatDate(payment.paidAt)} · {payment.method}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-[18px] font-bold text-slate-900">
                      {currency(payment.amount)}
                    </p>
                    <Badge className={cn("mt-1", meta.className)}>
                      <span className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
                      {meta.label}
                    </Badge>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                  <span className="flex items-center gap-1.5 text-[12.5px] text-slate-400">
                    <Receipt className="h-3.5 w-3.5" />
                    {payment.invoiceNo}
                  </span>
                  {payment.status === "paid" ? null : payment.reportedAt ? (
                    <span className="text-[13.5px] font-semibold text-blue-600">Onay bekliyor</span>
                  ) : (
                    <Button
                      variant={payment.status === "overdue" ? "red" : "blue"}
                      size="sm"
                      onClick={() => setPayId(payment.id)}
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      Ödeme Bildir
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(selected)}
        onClose={closeModal}
        title={reported ? "Bildiriminiz Alındı" : "Ödeme Bildir"}
        description={
          selected ? `${selected.period} aidatı · ${currency(selected.amount)}` : undefined
        }
      >
        {reported ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/60">
              <CheckCircle2 className="h-8 w-8" />
            </span>
            <p className="text-[16px] text-slate-600">
              Yönetim ödemenizi kontrol edip onayladığında aidat &quot;Ödendi&quot; olarak görünecek.
            </p>
            <Button variant="blue" className="mt-2 w-full" onClick={closeModal}>
              Tamam
            </Button>
          </div>
        ) : (
          <form onSubmit={submitReport} className="space-y-4">
            <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-[14px] text-slate-600 ring-1 ring-slate-100">
              Bu ekrandan para çekilmez. Aidatı yönetime ödedikten sonra buradan haber verin.
            </p>
            <div>
              <Label htmlFor="method">Nasıl ödediniz?</Label>
              <Select id="method" value={method} onChange={(event) => setMethod(event.target.value)}>
                {METHODS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </div>
            {error ? (
              <p className="rounded-xl bg-red-50 px-3 py-2.5 text-[14px] font-medium text-red-600 ring-1 ring-red-100">
                {error}
              </p>
            ) : null}
            <Button type="submit" variant="blue" className="w-full">
              <CheckCircle2 className="h-4 w-4" />
              Ödediğimi Bildir
            </Button>
          </form>
        )}
      </Modal>
    </div>
  );
}
