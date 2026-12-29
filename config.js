/**
 * ============================================================================
 * ZERO-CODE CONFIGURATION FILE (config.js)
 * ============================================================================
 * You only need to paste 3 things below before uploading to GitHub Pages:
 *   1. GOOGLE_CLIENT_ID   -> From Google Cloud Console (OAuth 2.0 Web Client)
 *   2. SPREADSHEET_ID     -> From your Google Sheet URL (between /d/ and /edit)
 *   3. SUPER_ADMIN_EMAILS -> Your company Google email(s)
 *
 * Everything else (Dashboard Name, Processes, Shifts, Holidays, Rules, Members)
 * can be customized visually inside the website's "Customize & Settings" button!
 * ============================================================================
 */

window.QNT_CONFIG = {
  // 1. PASTE YOUR GOOGLE CLOUD OAUTH CLIENT ID HERE:
  GOOGLE_CLIENT_ID: "374459551775-se3kbqv8fi2coulqijodmnn8cg8haojf.apps.googleusercontent.com",

  // 2. PASTE YOUR GOOGLE SHEET ID HERE:
  SPREADSHEET_ID: "1KuK7DBxDPaCMFOInn93sDeg1_Xka2_-mAjbUII1aSv0",

  // 3. PASTE ADMIN EMAILS HERE (lowercase, comma-separated):
  SUPER_ADMIN_EMAILS: [
    "aniket.chatterjee@mediaradar.com",
    "karan.pelluri@mediaradar.com",
"vaibhav.singh@mediaradar.com"
  ],

  // Optional: Restrict Google login prompt to your company Workspace domain (leave "" to allow any domain in sheet)
  ALLOWED_COMPANY_DOMAIN: "",

  // Keep true while testing; set to false once your Google Client ID & Sheet ID are live if you want SSO-only screen
  ENABLE_DEMO_MODE: true,

  // Default App Settings (Admins can edit all of these live from the UI Settings Drawer!)
  DEFAULTS: {
    appName: "MediaRadar QnT Workspace",
    appSubtitle: "Attendance, Live Shift Tracker, Production & Monthly Roster",
    announcement: "2027 India Holiday Schedule active. Maximum 2 Optional Holidays per year (apply in HiBob as well).",
    standardShiftHours: 9,
    halfDayShiftHours: 4.5,
    autoLogoutHours: 10,
    maxBreakMinutes: 60,
    maxOptionalHolidaysPerYear: 2,
    enableWfoToggle: true,

    processes: [
      "Canada All Process",
      "VX0 Classification",
      "VXO US Attribution",
      "EWS",
      "Product Creation",
      "VX2 Mapping",
      "VX2 Radio",
      "VX1 Mapping",
      "VX2 Classification",
      "Email & Outdoor",
      "HARM + CQM",
      "Component Entry",
      "Contacts & EWS",
      "VX1 Radio / Print / Attribution",
      "VX01 Radio & Print",
      "VX Radio NE + CE"
    ],

    shifts: [
      { id: "general", name: "General", start: "11:00", end: "20:00" },
      { id: "evening_ews", name: "Evening", start: "16:00", end: "01:00" },
      { id: "evening_late", name: "Evening (17-02)", start: "17:00", end: "02:00" },
      { id: "night_early", name: "Night (19-04)", start: "19:00", end: "04:00" },
      { id: "night", name: "Night", start: "21:00", end: "06:00" },
      { id: "morning", name: "Morning", start: "07:00", end: "16:00" },
      { id: "noon", name: "Noon", start: "15:00", end: "00:00" }
    ],

    woffPresets: [
      { id: "Sat-Sun", label: "Sat & Sun (Default)", days: [6, 0] },
      { id: "Thu-Fri", label: "Thu & Fri", days: [4, 5] },
      { id: "Sun-Mon", label: "Sun & Mon", days: [0, 1] },
      { id: "Fri-Sat", label: "Fri & Sat", days: [5, 6] }
    ],

    leaveTypes: [
      { code: "Planned Leave", label: "Planned Leave", headcountWeight: 0 },
      { code: "Earned Leave", label: "Earned Leave (EL)", headcountWeight: 0 },
      { code: "Compensatory Leave", label: "Compensatory Leave (Comp-Off)", headcountWeight: 0 },
      { code: "Sick Leave", label: "Sick Leave (SL)", headcountWeight: 0 },
      { code: "Casual Leave", label: "Casual Leave (CL)", headcountWeight: 0 },
      { code: "Unplanned Leave", label: "Unplanned Leave", headcountWeight: 0 },
      { code: "1st half", label: "1st Half Working (0.5d)", headcountWeight: 0.5 },
      { code: "2nd half", label: "2nd Half Working (0.5d)", headcountWeight: 0.5 },
      { code: "Optional Holiday", label: "Optional Holiday (Max 2/yr)", headcountWeight: 0 },
      { code: "Holiday working", label: "Holiday Working (Opt-In)", headcountWeight: 1 }
    ],

    defaultTasks: [
      { name: "Break (Forgot to punch)", countable: false, isBreakTask: true },
      { name: "Creative Attribution", countable: true, isBreakTask: false },
      { name: "VX0 Classification Audit", countable: true, isBreakTask: false },
      { name: "Product Creation & QC", countable: true, isBreakTask: false },
      { name: "Canada CQM & QC", countable: true, isBreakTask: false },
      { name: "EWS Queue Processing", countable: true, isBreakTask: false },
      { name: "Radio / Print / Outdoor Mapping", countable: true, isBreakTask: false },
      { name: "HARM Review", countable: true, isBreakTask: false },
      { name: "Component Entry", countable: true, isBreakTask: false },
      { name: "Team Huddle / Calibration Meeting", countable: false, isBreakTask: false },
      { name: "Training / Documentation / KT", countable: false, isBreakTask: false }
    ],

    // MediaRadar 2027 India Holiday Schedule (Pre-loaded from official PDF)
    holidays: [
      // Mandatory Holidays (8)
      { date: "2027-01-14", name: "Makar Sankranti", type: "Mandatory" },
      { date: "2027-01-26", name: "Republic Day", type: "Mandatory" },
      { date: "2027-03-22", name: "Holi", type: "Mandatory" },
      { date: "2027-04-15", name: "Ram Navami", type: "Mandatory" },
      { date: "2027-05-17", name: "Bakrid / Eid-ul-Adha", type: "Mandatory" },
      { date: "2027-08-17", name: "Raksha Bandhan", type: "Mandatory" },
      { date: "2027-10-29", name: "Diwali / Deepavali", type: "Mandatory" },
      { date: "2027-12-31", name: "New Year's Eve", type: "Mandatory" },

      // Optional Holidays (26) - Max 2 per year
      { date: "2027-01-01", name: "New Year's Day", type: "Optional" },
      { date: "2027-01-15", name: "Pongal / Guru Gobind Singh Jayanti", type: "Optional" },
      { date: "2027-02-11", name: "Vasant Panchami", type: "Optional" },
      { date: "2027-02-19", name: "Chhatrapati Shivaji Maharaj Jayanti", type: "Optional" },
      { date: "2027-03-06", name: "Maha Shivaratri", type: "Optional" },
      { date: "2027-03-10", name: "Eid-ul-Fitr", type: "Optional" },
      { date: "2027-03-26", name: "Good Friday", type: "Optional" },
      { date: "2027-04-07", name: "Gudi Padwa / Ugadi / Cheti Chand", type: "Optional" },
      { date: "2027-04-14", name: "Ambedkar Jayanti", type: "Optional" },
      { date: "2027-04-19", name: "Mahavir Jayanti", type: "Optional" },
      { date: "2027-05-01", name: "International Workers' Day", type: "Optional" },
      { date: "2027-05-20", name: "Buddha Purnima", type: "Optional" },
      { date: "2027-06-16", name: "Muharram / Ashura", type: "Optional" },
      { date: "2027-08-15", name: "Independence Day", type: "Optional" },
      { date: "2027-08-25", name: "Janmashtami", type: "Optional" },
      { date: "2027-09-04", name: "Ganesh Chaturthi", type: "Optional" },
      { date: "2027-09-12", name: "Onam", type: "Optional" },
      { date: "2027-10-02", name: "Mahatma Gandhi Jayanti", type: "Optional" },
      { date: "2027-10-09", name: "Dussehra / Vijaya Dashami", type: "Optional" },
      { date: "2027-10-27", name: "Dhanteras", type: "Optional" },
      { date: "2027-10-30", name: "Govardhan Puja", type: "Optional" },
      { date: "2027-10-31", name: "Bhai Duj", type: "Optional" },
      { date: "2027-11-04", name: "Chhat Puja", type: "Optional" },
      { date: "2027-11-14", name: "Guru Nanak Jayanti", type: "Optional" },
      { date: "2027-11-24", name: "Guru Tegh Bahadur Martyrdom Day", type: "Optional" },
      { date: "2027-12-25", name: "Christmas", type: "Optional" }
    ],

    // Pre-extracted QnT Team Template from Jan 27 Roster (Admins can edit emails/roles in 1 click)
    seedMembers: [
      {
            "name": "Anshi Verma",
            "email": "anshi.verma@mediaradar.com",
            "process": "VX0 Classification",
            "role": "admin",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Diganta Chakraborty",
            "email": "diganta.chakraborty@mediaradar.com",
            "process": "VX0 Classification",
            "role": "admin",
            "shiftName": "Evening",
            "shiftStart": "17:00",
            "shiftEnd": "02:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Sanjoy Karmakar",
            "email": "sanjoy.karmakar@mediaradar.com",
            "process": "VX0 Classification",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Dwaipayan Chakraborty",
            "email": "dwaipayan.chakraborty@mediaradar.com",
            "process": "VX0 Classification",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Subhasree Bhattacharya",
            "email": "subhasree.bhattacharya@mediaradar.com",
            "process": "VX0 Classification",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Bhakti Dave",
            "email": "bhakti.dave@mediaradar.com",
            "process": "VX0 Classification",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Priyanka Patel",
            "email": "priyanka.patel@mediaradar.com",
            "process": "VX0 Classification",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Astha Gupta",
            "email": "astha.gupta@mediaradar.com",
            "process": "VXO US Attribution",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Swarnandu Nandy",
            "email": "swarnandu.nandy@mediaradar.com",
            "process": "VXO US Attribution",
            "role": "employee",
            "shiftName": "Night",
            "shiftStart": "21:00",
            "shiftEnd": "06:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Vraj Shah",
            "email": "vraj.shah@mediaradar.com",
            "process": "VXO US Attribution",
            "role": "employee",
            "shiftName": "Night",
            "shiftStart": "21:00",
            "shiftEnd": "06:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Aniket Chatterjee",
            "email": "aniket.chatterjee@mediaradar.com",
            "process": "VXO US Attribution",
            "role": "employee",
            "shiftName": "Night",
            "shiftStart": "19:00",
            "shiftEnd": "04:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Prachi Bhadoria",
            "email": "prachi.bhadoria@mediaradar.com",
            "process": "VXO US Attribution",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Pooja Jadia",
            "email": "pooja.jadia@mediaradar.com",
            "process": "Product Creation",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Arshia Verma",
            "email": "arshia.verma@mediaradar.com",
            "process": "Product Creation",
            "role": "employee",
            "shiftName": "Evening",
            "shiftStart": "17:00",
            "shiftEnd": "02:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Mohmmad Sahbaz",
            "email": "mohmmad.sahbaz@mediaradar.com",
            "process": "Product Creation",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Sandeep Kodakandla",
            "email": "sandeep.kodakandla@mediaradar.com",
            "process": "Product Creation",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Savana Khatun",
            "email": "savana.khatun@mediaradar.com",
            "process": "Product Creation",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Rutvi Shah",
            "email": "rutvi.shah@mediaradar.com",
            "process": "VX1 Mapping",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Bhaumik Khalasi",
            "email": "bhaumik.khalasi@mediaradar.com",
            "process": "VX1 Mapping",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Divya Mulchandani",
            "email": "divya.mulchandani@mediaradar.com",
            "process": "Email & Outdoor",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Sunil Patil",
            "email": "sunil.patil@mediaradar.com",
            "process": "Email & Outdoor",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Aritra Paul",
            "email": "aritra.paul@mediaradar.com",
            "process": "VX1 Radio / Print / Attribution",
            "role": "employee",
            "shiftName": "Night",
            "shiftStart": "21:00",
            "shiftEnd": "06:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Saipriya Rangu",
            "email": "saipriya.rangu@mediaradar.com",
            "process": "Component Entry",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Harshita Srivastav",
            "email": "harshita.srivastav@mediaradar.com",
            "process": "VX Radio NE + CE",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Rashmi Prasad",
            "email": "rashmi.prasad@mediaradar.com",
            "process": "VX2 Classification",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Vaibhav Thakkar",
            "email": "vaibhav.thakkar@mediaradar.com",
            "process": "VX2 Classification",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Mahendra Nath Rathod",
            "email": "mahendra.nath.rathod@mediaradar.com",
            "process": "VX2 Mapping",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Gaurav Panjabi",
            "email": "gaurav.panjabi@mediaradar.com",
            "process": "VX2 Mapping",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Anand Chauhan",
            "email": "anand.chauhan@mediaradar.com",
            "process": "VX2 Mapping",
            "role": "employee",
            "shiftName": "Night",
            "shiftStart": "21:00",
            "shiftEnd": "06:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Shikha Parashar",
            "email": "shikha.parashar@mediaradar.com",
            "process": "VX2 Radio",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Anant Vincent",
            "email": "anant.vincent@mediaradar.com",
            "process": "VX2 Radio",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Arnab Ghosh",
            "email": "arnab.ghosh@mediaradar.com",
            "process": "EWS",
            "role": "employee",
            "shiftName": "Evening",
            "shiftStart": "16:00",
            "shiftEnd": "01:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Annwesha Mukherjee",
            "email": "annwesha.mukherjee@mediaradar.com",
            "process": "EWS",
            "role": "employee",
            "shiftName": "Evening",
            "shiftStart": "16:00",
            "shiftEnd": "01:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Deborjita Ghosh",
            "email": "deborjita.ghosh@mediaradar.com",
            "process": "EWS",
            "role": "employee",
            "shiftName": "Evening",
            "shiftStart": "16:00",
            "shiftEnd": "01:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Tarbinder Kaur",
            "email": "tarbinder.kaur@mediaradar.com",
            "process": "EWS",
            "role": "employee",
            "shiftName": "Evening",
            "shiftStart": "16:00",
            "shiftEnd": "01:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Nilanjana Sengupta",
            "email": "nilanjana.sengupta@mediaradar.com",
            "process": "EWS",
            "role": "employee",
            "shiftName": "Evening",
            "shiftStart": "16:00",
            "shiftEnd": "01:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Aniroodh Singh Rathod",
            "email": "aniroodh.singh.rathod@mediaradar.com",
            "process": "Contacts & EWS",
            "role": "employee",
            "shiftName": "Noon",
            "shiftStart": "15:00",
            "shiftEnd": "00:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Mansi shah",
            "email": "mansi.shah@mediaradar.com",
            "process": "Canada All Process",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Roopam Srivastava",
            "email": "roopam.srivastava@mediaradar.com",
            "process": "Canada All Process",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Sandesh Salunke",
            "email": "sandesh.salunke@mediaradar.com",
            "process": "Canada All Process",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Chaitrali Rane",
            "email": "chaitrali.rane@mediaradar.com",
            "process": "Canada All Process",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Anwesa Das",
            "email": "anwesa.das@mediaradar.com",
            "process": "Canada All Process",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Aesha Butala",
            "email": "aesha.butala@mediaradar.com",
            "process": "HARM + CQM",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Kumkum Gohil",
            "email": "kumkum.gohil@mediaradar.com",
            "process": "HARM + CQM",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Shivani Parashar",
            "email": "shivani.parashar@mediaradar.com",
            "process": "HARM + CQM",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Nikesh Patel",
            "email": "nikesh.patel@mediaradar.com",
            "process": "HARM + CQM",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Rinju Sajumon",
            "email": "rinju.sajumon@mediaradar.com",
            "process": "HARM + CQM",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      },
      {
            "name": "Saptami Pai",
            "email": "saptami.pai@mediaradar.com",
            "process": "HARM + CQM",
            "role": "employee",
            "shiftName": "General",
            "shiftStart": "11:00",
            "shiftEnd": "20:00",
            "woffPreset": "Sat-Sun",
            "status": "active"
      }
]
  }
};
