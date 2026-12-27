"use client";

import React, { useState } from "react";
import { Check, Copy, MessageCircle, Share2 } from "lucide-react";
import { Button, Card, useToast } from "@/design-system";
import { useAuth } from "@/lib/auth-context";

export function ShareReferralCard() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [copied, setCopied] = useState(false);

  const refCode = user?.id ? user.id.slice(0, 8) : "";
  const shareUrl = refCode
    ? `https://selectyourclinic.com/?ref=${refCode}`
    : "https://selectyourclinic.com";
  const shareText = `I'm using SelectYourClinic to compare verified dental clinics calmly and for free. Check it out: ${shareUrl}`;
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      pushToast("Invite link copied.", "success");
      setTimeout(() => setCopied(false), 2500);
    } catch {
      pushToast("Unable to copy link on this device.", "error");
    }
  }

  async function handleNativeShare() {
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: "SelectYourClinic — Choice, made clear.",
          text: "Compare verified dental clinics calmly and for free.",
          url: shareUrl,
        });
        return;
      } catch {
        // User canceled native share
        return;
      }
    }
    await handleCopy();
  }

  return (
    <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
      <div className="space-y-1">
        <p className="text-[12px] font-bold uppercase tracking-wider text-[#A4522C]">
          Share SelectYourClinic
        </p>
        <h2 className="text-[19px] font-semibold text-[#1D3B2F]">
          Know someone looking for a trusted dental clinic?
        </h2>
        <p className="text-[14px] text-[#3F594E]">
          Share your private invite link in one tap — always 100% free for
          patients, zero spam.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="flex-1 min-h-[44px] rounded-xl border border-[#1D3B2F]/16 bg-[#F3ECE1]/60 px-3.5 py-2.5 text-[13.5px] font-medium text-[#1D3B2F] truncate flex items-center">
          {shareUrl}
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="secondary" size="md" onClick={() => void handleCopy()}>
            {copied ? (
              <>
                <Check className="h-4 w-4 inline mr-1.5" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 inline mr-1.5" aria-hidden="true" />
                Copy link
              </>
            )}
          </Button>
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-[#1D3B2F] px-4 py-2 text-[14px] font-semibold text-[#F3ECE1] hover:bg-[#152D23] transition-colors"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            <span>WhatsApp</span>
          </a>
          <Button
            variant="ghost"
            size="md"
            onClick={() => void handleNativeShare()}
            aria-label="Share via device menu"
          >
            <Share2 className="h-4 w-4 inline mr-1" aria-hidden="true" />
            Share
          </Button>
        </div>
      </div>
    </Card>
  );
}
