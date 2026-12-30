import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const API = (import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");
const DAY_MS = 24 * 60 * 60 * 1000;

function dateOffset(days) {
  return new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
}

function daysFromToday(date) {
  return (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${dateOffset(0)}T00:00:00Z`)) / DAY_MS;
}

function Photo({ src, alt, className }) {
  const [image, setImage] = useState(src);
  const [fallbackUsed, setFallbackUsed] = useState(false);

  useEffect(() => {
    setImage(src);
    setFallbackUsed(false);
  }, [src]);

  return (
    <img
      className={className}
      src={image}
      alt={alt}
      onError={() => {
        if (!fallbackUsed) {
          setImage("https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=85");
          setFallbackUsed(true);
        }
      }}
    />
  );
}

function Icon({ name, size = 18 }) {
  const icons = {
    search: <><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></>,
    pin: <><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2"/></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 6-7 8-7s7 2 8 7"/></>,
    star: <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/>,
    heart: <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z"/>,
    arrow: <path d="M5 12h14m-5-5 5 5-5 5"/>
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>;
}

function App() {
  const [properties, setProperties] = useState([]);
  const [selected, setSelected] = useState(null);
  const [booking, setBooking] = useState(null);
  const [location, setLocation] = useState("");
  const [checkIn, setCheckIn] = useState(dateOffset(7));
  const [checkOut, setCheckOut] = useState(dateOffset(10));
  const [guests, setGuests] = useState(2);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [bookingError, setBookingError] = useState("");
  const [availability, setAvailability] = useState(null);
  const [availableRoomNumbers, setAvailableRoomNumbers] = useState([]);
  const [selectedRoomNumbers, setSelectedRoomNumbers] = useState([]);
  const [submittingBooking, setSubmittingBooking] = useState(false);
  const [confirmingBooking, setConfirmingBooking] = useState(false);
  const [cancellingBooking, setCancellingBooking] = useState(false);
  const [cancellationError, setCancellationError] = useState("");

  async function search(event) {
    if (event) event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ location, checkIn, checkOut, guests });
      const response = await fetch(`${API}/properties?${params}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not search stays.");
      setProperties(data.properties);
      if (event) document.getElementById("stays")?.scrollIntoView({ behavior: "smooth" });
    } catch (requestError) {
      setError(requestError.message || "The server could not be reached. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { search(); }, []);

  useEffect(() => {
    if (!selected) return undefined;
    const controller = new AbortController();
    const params = new URLSearchParams({ propertyId: selected.id, checkIn, checkOut });
    setAvailability(null);
    setBookingError("");
    fetch(`${API}/availability?${params}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Could not check availability.");
        setAvailability(data);
        setAvailableRoomNumbers(data.availableRoomNumbers);
        setSelectedRoomNumbers((current) => {
          const stillAvailable = current.filter((roomNumber) => data.availableRoomNumbers.includes(roomNumber));
          return stillAvailable.length ? stillAvailable : data.availableRoomNumbers.slice(0, 1);
        });
      })
      .catch((requestError) => {
        if (requestError.name !== "AbortError") {
          setBookingError(requestError.message || "Could not check availability.");
        }
      });
    return () => controller.abort();
  }, [selected, checkIn, checkOut]);

  async function createBooking(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSubmittingBooking(true);
    setBookingError("");
    try {
      const response = await fetch(`${API}/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          propertyId: selected.id,
          guestName: form.get("guestName"),
          email: form.get("email"),
          phone: form.get("phone"),
          checkIn,
          checkOut,
          guests,
          rooms: selectedRoomNumbers.length,
          roomNumbers: selectedRoomNumbers
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not complete this booking.");
      setBooking(data);
    } catch (requestError) {
      setBookingError(requestError.message || "The server could not be reached. Please try again.");
    } finally {
      setSubmittingBooking(false);
    }
  }

  async function cancelBooking() {
    setCancellingBooking(true);
    setCancellationError("");
    try {
      const response = await fetch(`${API}/bookings/${booking.bookingId}/cancel`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not cancel this reservation.");
      setBooking(data);
    } catch (requestError) {
      setCancellationError(requestError.message || "The server could not be reached. Please try again.");
    } finally {
      setCancellingBooking(false);
    }
  }

  async function confirmBooking() {
    setConfirmingBooking(true);
    setCancellationError("");
    try {
      const response = await fetch(`${API}/bookings/${booking.bookingId}/confirm`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not confirm this reservation.");
      setBooking(data);
    } catch (requestError) {
      setCancellationError(requestError.message || "The server could not be reached. Please try again.");
    } finally {
      setConfirmingBooking(false);
    }
  }

  const today = dateOffset(0);

  return (
    <main>
      {booking ? (
        <section className="confirmation">
          <nav className="nav"><button className="brand" onClick={() => { setBooking(null); setSelected(null); }}>serene<span>stays</span></button></nav>
          <div className="confirmation-card">
            <div className="success-mark">✓</div>
            <p className="eyebrow">{booking.status === "CANCELLED" ? "Reservation cancelled" : `Reservation ${booking.status.toLowerCase()}`}</p>
            <h1>{booking.status === "CANCELLED" ? "Your room is released." : booking.status === "PENDING" ? "Confirm your stay?" : "Your stay is all set."}</h1>
            <p>{booking.status === "CANCELLED" ? "The selected room is available to other guests again." : booking.status === "PENDING" ? "Your selected room is being held. Confirm the demo reservation or cancel it to release the room." : "Your reservation details are below. Keep your booking ID for reference."}</p>
            <div className="booking-summary">
              <div><span>Booking ID</span><strong>{booking.bookingId}</strong></div>
              <div><span>Stay</span><strong>{selected?.name || properties.find((p) => p.id === booking.propertyId)?.name}</strong></div>
              <div><span>Room{booking.roomNumbers.length > 1 ? "s" : ""}</span><strong>{booking.roomNumbers.join(", ")}</strong></div>
              <div><span>Dates</span><strong>{booking.checkIn} to {booking.checkOut}</strong></div>
              <div><span>Total for stay</span><strong>₹{booking.total.toLocaleString("en-IN")}</strong></div>
            </div>
            {cancellationError && <p className="form-error" role="alert">{cancellationError}</p>}
            {booking.status === "PENDING" && <button className="primary confirm-booking" onClick={confirmBooking} disabled={confirmingBooking}>{confirmingBooking ? "Confirming..." : "Confirm reservation"}</button>}
            {booking.status !== "CANCELLED" && <button className="cancel-booking" onClick={cancelBooking} disabled={cancellingBooking}>{cancellingBooking ? "Cancelling..." : "Cancel reservation"}</button>}
            <button className="primary" onClick={() => { setBooking(null); setSelected(null); }}>Explore more stays</button>
          </div>
        </section>
      ) : selected ? (
        <section>
          <nav className="nav detail-nav">
            <button className="brand" onClick={() => setSelected(null)}>serene<span>stays</span></button>
            <button className="back" onClick={() => setSelected(null)}>← Back to stays</button>
          </nav>
          <div className="detail-layout">
            <div className="detail-main">
              <Photo className="detail-image" src={selected.image} alt={selected.name} />
              <p className="eyebrow">{selected.category} stay</p>
              <h1>{selected.name}</h1>
              <p className="detail-location"><Icon name="pin" /> {selected.location}</p>
              <p className="description">{selected.description}</p>
              <h3>What this place offers</h3>
              <div className="amenities">{selected.amenities.map((item) => <span key={item}>✓ {item}</span>)}</div>
            </div>
            <aside className="booking-panel">
              <div className="price-line"><div><strong>₹{(availability?.averageNightlyRate || selected.price).toLocaleString("en-IN")}</strong> <span>/ night avg.</span></div><span>★ {selected.rating}</span></div>
              <form onSubmit={createBooking}>
                <label>Full name<input name="guestName" required placeholder="Your name" /></label>
                <label>Email<input name="email" type="email" required placeholder="you@example.com" /></label>
                <label>Phone number<input name="phone" type="tel" required placeholder="+91 98765 43210" /></label>
                <div className="form-row">
                  <label>Check in<input type="date" value={checkIn} min={today} onChange={(e) => {
                    setCheckIn(e.target.value);
                    if (e.target.value >= checkOut) setCheckOut(dateOffset(daysFromToday(e.target.value) + 1));
                  }} /></label>
                  <label>Check out<input type="date" value={checkOut} min={dateOffset(Math.max(1, daysFromToday(checkIn) + 1))} onChange={(e) => setCheckOut(e.target.value)} /></label>
                </div>
                <label>Guests<select value={guests} onChange={(e) => setGuests(Number(e.target.value))}>{[1,2,3,4,5,6].map(n => <option key={n} value={n}>{n} guest{n > 1 ? "s" : ""}</option>)}</select></label>
                <fieldset className="room-options" disabled={!availability?.availableRooms}>
                  <legend>Choose your room{availableRoomNumbers.length > 1 ? "s" : ""}</legend>
                  {availableRoomNumbers.map((roomNumber) => (
                    <label className="room-option" key={roomNumber}>
                      <input
                        type="checkbox"
                        checked={selectedRoomNumbers.includes(roomNumber)}
                        disabled={!selectedRoomNumbers.includes(roomNumber) && selectedRoomNumbers.length >= 5}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelectedRoomNumbers((current) => checked
                            ? [...current, roomNumber]
                            : current.filter((selectedRoom) => selectedRoom !== roomNumber));
                        }}
                      />
                      <span>Room {roomNumber}</span>
                      <small>Available</small>
                    </label>
                  ))}
                </fieldset>
                {!availability && !bookingError && <p className="availability-loading">Checking room availability...</p>}
                {availability && <div className="availability-note">{availability.availableRooms
                  ? `${availability.availableRooms} room${availability.availableRooms === 1 ? "" : "s"} available · ${availability.nights} night${availability.nights === 1 ? "" : "s"}`
                  : "Fully booked for these dates"}</div>}
                {availability?.nightlyRates?.some((night) => night.label !== "Standard rate") && <details className="rate-breakdown">
                  <summary>View nightly rate details</summary>
                  {availability.nightlyRates.map((night) => <div key={night.date}><span>{night.date} · {night.label}</span><strong>₹{night.rate.toLocaleString("en-IN")}</strong></div>)}
                </details>}
                {availability?.availableRooms > 0 && selectedRoomNumbers.length > 0 && <div className="total-line"><span>Estimated stay total</span><strong>₹{(availability.total * selectedRoomNumbers.length).toLocaleString("en-IN")}</strong></div>}
                {bookingError && <p className="form-error" role="alert">{bookingError}</p>}
                <button className="primary" type="submit" disabled={submittingBooking || !availability?.availableRooms || selectedRoomNumbers.length === 0}>{submittingBooking ? "Confirming..." : "Reserve this stay"} <Icon name="arrow" /></button>
              </form>
            </aside>
          </div>
        </section>
      ) : (
        <>
          <header className="hero">
            <nav className="nav">
              <button className="brand" onClick={() => search()}>serene<span>stays</span></button>
              <div className="nav-links"><a href="#stays">Discover</a><a href="#stays">Stays</a><button className="host-button">List your property</button></div>
            </nav>
            <div className="hero-content">
              <p className="eyebrow">Handpicked stays across India</p>
              <h1>Find a place that<br />feels like <em>you.</em></h1>
              <p className="hero-copy">Thoughtful escapes, hidden corners, and memorable stays —<br />curated for the way you travel.</p>
              <form className="search-bar" onSubmit={search}>
                <label><Icon name="pin" /><span><small>Where</small><input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Search a state or city" /></span></label>
                <label><Icon name="calendar" /><span><small>Check in</small><input type="date" value={checkIn} min={today} onChange={(e) => setCheckIn(e.target.value)} /></span></label>
                <label><Icon name="calendar" /><span><small>Check out</small><input type="date" value={checkOut} min={dateOffset(Math.max(1, daysFromToday(checkIn) + 1))} onChange={(e) => setCheckOut(e.target.value)} /></span></label>
                <label><Icon name="user" /><span><small>Guests</small><select value={guests} onChange={(e) => setGuests(e.target.value)}>{[1,2,3,4,5,6].map(n => <option key={n} value={n}>{n} guest{n > 1 ? "s" : ""}</option>)}</select></span></label>
                <button className="search-button" aria-label="Search"><Icon name="search" size={21} /></button>
              </form>
            </div>
          </header>
          <section className="stays-section" id="stays">
            <div className="section-heading"><div><p className="eyebrow">Stay somewhere special</p><h2>Homes with a sense of place</h2></div><button className="text-button">View all stays <Icon name="arrow" /></button></div>
            <p className="demo-note">Explore seeded demo stays, sample prices, and date-based room availability across India.</p>
            {error && <div className="form-error search-error" role="alert">{error}</div>}
            {loading ? <p className="loading">Finding beautiful stays...</p> : (
              <div className="property-grid">
                {properties.map((property) => (
                  <article className="property-card" key={property.id} onClick={() => setSelected(property)}>
                    <div className="card-image-wrap"><Photo src={property.image} alt={property.name} /><button className="heart" onClick={(e) => e.stopPropagation()} aria-label="Save stay"><Icon name="heart" size={17} /></button><span className="category">{property.category}</span></div>
                    <div className="card-body">
                      <div className="card-title"><h3>{property.name}</h3><span><Icon name="star" size={13} /> {property.rating}</span></div>
                      <p><Icon name="pin" size={14} /> {property.location}</p>
                      <p className="rooms-left">{property.availableRooms} room{property.availableRooms === 1 ? "" : "s"} available for your dates</p>
                      <div className="card-price"><div><strong>₹{property.averageNightlyRate.toLocaleString("en-IN")}</strong> <span>/ night avg.</span><small>₹{property.stayTotal.toLocaleString("en-IN")} total · 1 room</small></div><button>View stay <Icon name="arrow" size={15} /></button></div>
                    </div>
                  </article>
                ))}
              </div>
            )}
            {!loading && !error && properties.length === 0 && <div className="empty"><h3>No available stays for those dates</h3><p>Try different dates or another destination.</p></div>}
          </section>
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
