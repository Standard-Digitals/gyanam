/**
 * Gyanm centres. The one place this list lives: the Contact page and the website assistant both read it,
 * so an address or phone number is never answered differently in two places.
 */
export interface Center {
  id: string;
  city: string;
  address: string;
  phone: string;
  email: string;
  timing: string;
  mapsUrl: string;
  facilities: string[];
}

export const CENTERS: Center[] = [
  {
    id: "chandigarh",
    city: "Chandigarh (Head Office)",
    address: "SCO 13-14-15, Sector 34-A, Near Sub City Centre, Chandigarh - 160022",
    phone: "+91 9117 34 34 34",
    email: "chandigarh@gyanam.co.in",
    timing: "7:00 AM - 8:00 PM (Monday to Saturday)",
    mapsUrl: "https://maps.google.com/?q=Sector+34A+Chandigarh",
    facilities: ["CBT Computer Lab (120 Nodes)", "Library & Reading Room", "Publication & Bookstore", "1-on-1 Officer Doubt Counters"]
  },
  {
    id: "guwahati",
    city: "Guwahati (North-East Hub)",
    address: "GS Road, Near Christian Basti Flyover, Opp. ABC Bus Stop, Guwahati, Assam - 781005",
    phone: "+91 9117 35 35 35",
    email: "guwahati@gyanam.co.in",
    timing: "8:00 AM - 7:00 PM (Monday to Saturday)",
    mapsUrl: "https://maps.google.com/?q=Christian+Basti+Guwahati",
    facilities: ["Assam ADRE & APSC Wing", "Assamese Language Material Desk", "Speed Test Center"]
  },
  {
    id: "delhi",
    city: "New Delhi Center",
    address: "2nd Floor, Kingsway Camp, Near GTB Nagar Metro Station Gate No. 1, New Delhi - 110009",
    phone: "+91 9117 36 36 36",
    email: "delhi@gyanam.co.in",
    timing: "7:30 AM - 8:30 PM (Daily)",
    mapsUrl: "https://maps.google.com/?q=Kingsway+Camp+GTB+Nagar+Delhi",
    facilities: ["SSC CGL Special Speed Test Wing", "Civil Services Discussion Rooms", "Live Studio"]
  },
  {
    id: "patiala",
    city: "Patiala Academy",
    address: "Leela Bhawan Chowk, Above State Bank of India, Patiala, Punjab - 147001",
    phone: "+91 9117 37 37 37",
    email: "patiala@gyanam.co.in",
    timing: "8:00 AM - 7:00 PM (Monday to Saturday)",
    mapsUrl: "https://maps.google.com/?q=Leela+Bhawan+Patiala",
    facilities: ["Punjab State Exams Cell", "Physical Library", "Weekly Mock Test Center"]
  },
  {
    id: "bathinda",
    city: "Bathinda Branch",
    address: "100 Feet Road, Near Gope Cinema, Bathinda, Punjab - 151001",
    phone: "+91 9117 38 38 38",
    email: "bathinda@gyanam.co.in",
    timing: "8:00 AM - 7:00 PM (Mon-Sat)",
    mapsUrl: "https://maps.google.com/?q=100+Feet+Road+Bathinda",
    facilities: ["Bank PO Special Batch", "Physical Books Counter", "Doubt Desk"]
  }
];
