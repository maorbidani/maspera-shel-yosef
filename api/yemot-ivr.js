import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

function getIsraelDate(daysToAdd = 0) {
  const now = new Date();
  const israelTime = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' }));
  israelTime.setDate(israelTime.getDate() + daysToAdd);
  const year = israelTime.getFullYear();
  const month = String(israelTime.getMonth() + 1).padStart(2, '0');
  const day = String(israelTime.getDate()).padStart(2, '0');
  return {
    dateStr: `${year}-${month}-${day}`,
    dayOfWeek: String(israelTime.getDay()),
    currentMinutes: israelTime.getHours() * 60 + israelTime.getMinutes(),
    isToday: daysToAdd === 0
  };
}

function timeToMinutes(timeStr) {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTime(totalMinutes) {
  const h = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const m = String(totalMinutes % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');

  try {
    const data = { ...req.query, ...req.body };
    const callerPhone = data.ApiPhone || 'לא ידוע';
    const action = data.action;
    const dayChoice = data.day;
    const slotChoice = data.slot;
    const cancelConfirm = data.cancel;

    if (!action) {
      return res.send(
        'read=t-שלום וברוכים הבאים למספרת יוסף נחמני. לקביעת תור חדש הקישו 1, לבדיקה או ביטול של תור קיים הקישו 2=action,,1,1,7,No'
      );
    }

    if (action === '2') {
      const todayInfo = getIsraelDate(0);
      const { data: existingAppts } = await supabase
        .from('appointments')
        .select('*')
        .eq('customer_phone', callerPhone)
        .eq('status', 'booked')
        .gte('appointment_date', todayInfo.dateStr)
        .order('appointment_date', { ascending: true })
        .order('start_time', { ascending: true });

      if (!existingAppts || existingAppts.length === 0) {
        return res.send('id_list_message=t-לא נמצאו תורים עתידיים הרשומים על מספר טלפון זה.&go_to_folder=hangup');
      }

      const nextAppt = existingAppts;
      const cleanTime = nextAppt.start_time.slice(0, 5);

      if (!cancelConfirm) {
        return res.send(
          `read=t-יש לך תור קיים בתאריך ${nextAppt.appointment_date} בשעה ${cleanTime}. לביטול התור הקישו 1, לסיום השיחה הקישו 2=cancel,,1,1,7,No`
        );
      }

      if (cancelConfirm === '1') {
        await supabase
          .from('appointments')
          .update({ status: 'cancelled' })
          .eq('id', nextAppt.id);

        return res.send('id_list_message=t-התור בוטל בהצלחה והתפנה ביומן. להתראות.&go_to_folder=hangup');
      }

      return res.send('id_list_message=t-התור נשמר כפי שהוא. להתראות.&go_to_folder=hangup');
    }

    if (!dayChoice) {
      return res.send(
        'read=t-לקביעת תור להיום הקישו 1, למחר הקישו 2, למחרתיים הקישו 3=day,,1,1,7,No'
      );
    }

    const daysOffset = parseInt(dayChoice, 10) - 1;
    if (isNaN(daysOffset) || daysOffset < 0 || daysOffset > 2) {
      return res.send('id_list_message=t-בחירה לא תקינה.&go_to_folder=hangup');
    }

    const targetDate = getIsraelDate(daysOffset);

    const { data: settings } = await supabase
      .from('barbershop_settings')
      .select('*')
      .limit(1)
      .single();

    if (!settings) {
      return res.send('id_list_message=t-אירעה שגיאה בטעינת הגדרות המספרה.&go_to_folder=hangup');
    }

    const daySchedule = settings.working_hours[targetDate.dayOfWeek];
    if (!daySchedule || !daySchedule.open) {
      return res.send('id_list_message=t-המספרה סגורה ביום שבחרתם. אנא חייגו שוב ובחרו יום אחר.&go_to_folder=hangup');
    }

    const { data: bookedAppointments } = await supabase
      .from('appointments')
      .select('start_time')
      .eq('appointment_date', targetDate.dateStr)
      .eq('status', 'booked');

    const bookedTimes = new Set(
      (bookedAppointments || []).map((a) => a.start_time.slice(0, 5))
    );

    const startMin = timeToMinutes(daySchedule.start);
    const endMin = timeToMinutes(daySchedule.end);
    const step = settings.slot_minutes || 25;

    const availableSlots = [];
    for (let m = startMin; m + step <= endMin; m += step) {
      if (targetDate.isToday && m <= targetDate.currentMinutes + 10) {
        continue;
      }
      const timeStr = minutesToTime(m);
      if (!bookedTimes.has(timeStr)) {
        availableSlots.push(timeStr);
      }
    }

    if (availableSlots.length === 0) {
      return res.send('id_list_message=t-לצערנו אין תורים פנויים ביום זה.&go_to_folder=hangup');
    }

    const displayedSlots = availableSlots.slice(0, 9);

    if (!slotChoice) {
      let prompt = 'התורים הפנויים הם: ';
      displayedSlots.forEach((time, index) => {
        prompt += `לשעה ${time} הקישו ${index + 1}. `;
      });

      return res.send(`read=t-${prompt}=slot,,1,1,7,No`);
    }

    const slotIndex = parseInt(slotChoice, 10) - 1;
    const chosenTime = displayedSlots[slotIndex];

    if (!chosenTime) {
      return res.send('id_list_message=t-בחירה לא תקינה. אנא נסו שוב.&go_to_folder=hangup');
    }

    const { data: doubleCheck } = await supabase
      .from('appointments')
      .select('id')
      .eq('appointment_date', targetDate.dateStr)
      .eq('start_time', `${chosenTime}:00`)
      .eq('status', 'booked');

    if (doubleCheck && doubleCheck.length > 0) {
      return res.send('id_list_message=t-מצטערים, תור זה נתפס ממש ברגע זה. אנא חייגו שוב לבחירת שעה אחרת.&go_to_folder=hangup');
    }

    const { error: insertError } = await supabase
      .from('appointments')
      .insert([
        {
          appointment_date: targetDate.dateStr,
          start_time: `${chosenTime}:00`,
          customer_name: `לקוח טלפוני (${callerPhone})`,
          customer_phone: callerPhone,
          source: 'phone',
          status: 'booked'
        }
      ]);

    if (insertError) {
      console.error('Supabase Insert Error:', insertError);
      return res.send('id_list_message=t-אירעה שגיאה בשמירת התור. אנא נסו שוב מאוחר יותר.&go_to_folder=hangup');
    }

    return res.send(
      `id_list_message=t-התור נקבע בהצלחה לתאריך ${targetDate.dateStr} בשעה ${chosenTime}. נשמח לראותך, להתראות.&go_to_folder=hangup`
    );

  } catch (err) {
    console.error('IVR Error:', err);
    return res.send('id_list_message=t-אירעה תקלה זמנית במערכת. אנא נסו שוב.&go_to_folder=hangup');
  }
}
