import { useState, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { CardioSportForm } from "@/components/CardioSportForm";

type Props = {
  userId: string;
  trigger?: ReactNode;
  defaultDate?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export function CardioSportDialog({
  userId,
  trigger,
  defaultDate,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
}: Props) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = (val: boolean) => {
    if (isControlled) {
      controlledOnOpenChange?.(val);
    } else {
      setInternalOpen(val);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="w-[calc(100vw-1.5rem)] sm:w-full max-w-lg max-h-[92vh] overflow-y-auto p-4 sm:p-6 rounded-2xl border-border/80 shadow-2xl">
        <DialogHeader className="text-left">
          <DialogTitle className="text-base sm:text-lg font-bold tracking-tight">Registrar Cardio / Esporte</DialogTitle>
        </DialogHeader>
        <CardioSportForm
          userId={userId}
          defaultDate={defaultDate}
          onSuccess={() => setOpen(false)}
          onCancel={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
