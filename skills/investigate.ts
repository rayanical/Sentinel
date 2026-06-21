import { Skill } from "@vercel/eve";
import { createClient } from "@supabase/supabase-js";
import { list_events } from "/workspace/mcp/google__rayanc2005_gmail_com.ts";
import { search_emails } from "/workspace/mcp/google__rayanc2005_gmail_com.ts";

const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

export const investigateSkill = new Skill({
  name: "investigate",
  description: "Analyzes a flagged transaction against calendar, location, and emails to determine fraud risk.",
  execute: async (context, { transaction }) => {
    const { amount, merchant_name, location, date } = transaction;
    const txCity = location?.city || "Unknown";
    
    // 1. Check current location state from Supabase
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('current_location, home_city')
      .eq('user_id', context.user.id)
      .single();

    const currentLocation = profile?.current_location || profile?.home_city;

    // 2. Cross-reference Calendar for travel
    const calendarData = await list_events({
      calendarId: "primary",
      timeMin: new Date(date).toISOString(),
      timeMax: new Date(new Date(date).getTime() + 86400000).toISOString(),
    });
    
    const isTraveling = calendarData.items?.some(event => 
      event.summary?.toLowerCase().includes("flight") || 
      event.location?.toLowerCase().includes(txCity.toLowerCase())
    );

    // 3. Cross-reference Email for receipts/confirmations
    const emailData = await search_emails({
      q: `${merchant_name} ${amount}`,
    });
    const hasReceipt = emailData.length > 0;

    // 4. Risk Assessment
    let riskLevel = "LOW";
    let reasoning = "Transaction matches known patterns or has a receipt.";

    if (txCity !== "Unknown" && txCity.toLowerCase() !== currentLocation?.toLowerCase() && !isTraveling) {
      riskLevel = "HIGH";
      reasoning = `Geographic mismatch: Transaction in ${txCity} but user is in ${currentLocation} with no travel found on calendar.`;
    } else if (!hasReceipt && amount > 500) {
      riskLevel = "MEDIUM";
      reasoning = "Large transaction without corresponding email receipt found.";
    }

    // 5. Store Flagged Transaction
    await supabase.from('flagged_transactions').insert({
      user_id: context.user.id,
      transaction_id: transaction.transaction_id,
      risk_level: riskLevel,
      reasoning,
      metadata: transaction
    });

    // 6. Notify Telegram if HIGH risk
    if (riskLevel === "HIGH") {
      await fetch(process.env.TELEGRAM_WEBHOOK_URL!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `🚨 HIGH RISK TRANSACTION ALERT\nMerchant: ${merchant_name}\nAmount: $${amount}\nLocation: ${txCity}\nReason: ${reasoning}`
        })
      });
    }

    return { riskLevel, reasoning };
  },
});
