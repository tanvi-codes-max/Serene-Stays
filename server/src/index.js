import "dotenv/config";
import { randomUUID } from "node:crypto";
import cors from "cors";
import express from "express";
import mongoose from "mongoose";
import {
  calculateNightlyRates,
  calculateStayTotal,
  dateIntervalsOverlap,
  nightsInStay
} from "./booking-utils.js";
import { getPropertyById, searchProperties } from "./data.js";

const app = express();
const allowedOrigins = process.env.CLIENT_ORIGIN
  ?.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors(allowedOrigins?.length ? { origin: allowedOrigins } : {}));
app.use(express.json());

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ADVANCE_DAYS = 365;
const MAX_STAY_NIGHTS = 30;

const bookingSchema = new mongoose.Schema({
  bookingId: { type: String, unique: true },
  propertyId: { type: String, index: true },
  guestName: String,
  email: String,
  phone: String,
  checkIn: String,
  checkOut: String,
  guests: Number,
  rooms: Number,
  roomNumbers: [String],
  nightlyRates: [{
    date: String,
    rate: Number,
    label: String
  }],
  total: Number,
  status: {
    type: String,
    enum: ["PENDING", "CONFIRMED", "CANCELLED"],
    default: "PENDING"
  }
}, { timestamps: true });

const Booking = mongoose.models.Booking || mongoose.model("Booking", bookingSchema);

const roomNightSchema = new mongoose.Schema({
  propertyId: { type: String, required: true },
  roomNumber: { type: String, required: true },
  night: { type: String, required: true },
  bookingId: { type: String, required: true }
}, { timestamps: true });
roomNightSchema.index({ propertyId: 1, roomNumber: 1, night: 1 }, { unique: true });
const RoomNight = mongoose.models.RoomNight || mongoose.model("RoomNight", roomNightSchema);

async function connectDatabase() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is required. Set it in server/.env before starting the API.");
  }
  await mongoose.connect(process.env.MONGO_URI);
  const topology = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!topology.setName && topology.msg !== "isdbgrid") {
    throw new Error("MongoDB transactions require a replica set or sharded cluster. Use MongoDB Atlas or configure a local replica set.");
  }
  await Promise.all([Booking.init(), RoomNight.init()]);
  await Booking.updateMany(
    { status: { $in: ["pending", "confirmed", "cancelled"] } },
    [{ $set: { status: { $toUpper: "$status" } } }],
    { updatePipeline: true }
  );
  console.log("MongoDB connected");
}

function dateOffset(days) {
  return new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateStayDates(checkIn, checkOut) {
  if (!validDate(checkIn) || !validDate(checkOut)) {
    return "Choose valid check-in and check-out dates.";
  }
  const start = Date.parse(`${checkIn}T00:00:00.000Z`);
  const end = Date.parse(`${checkOut}T00:00:00.000Z`);
  const today = Date.parse(`${dateOffset(0)}T00:00:00.000Z`);
  if (start < today) return "Check-in must be today or a future date.";
  if (end <= start) return "Check-out must be after check-in.";
  if (start - today > MAX_ADVANCE_DAYS * DAY_MS) {
    return `Bookings can be made up to ${MAX_ADVANCE_DAYS} days in advance.`;
  }
  if ((end - start) / DAY_MS > MAX_STAY_NIGHTS) {
    return `A stay can be up to ${MAX_STAY_NIGHTS} nights.`;
  }
  return null;
}

function nightsBetween(checkIn, checkOut) {
  return (Date.parse(`${checkOut}T00:00:00.000Z`) - Date.parse(`${checkIn}T00:00:00.000Z`)) / DAY_MS;
}

function seededReservations(property) {
  const seed = [...property.id].reduce((total, character) => total + character.charCodeAt(0), 0);
  const firstNight = 18 + (seed % 30);
  return [{
    propertyId: property.id,
    checkIn: dateOffset(firstNight),
    checkOut: dateOffset(firstNight + 2),
    roomNumbers: property.roomNumbers.slice(0, seed % 2 ? 1 : 2)
  }];
}

async function getAvailableRoomNumbers(property, checkIn, checkOut, session) {
  const bookedRoomNumbers = new Set();
  for (const reservation of seededReservations(property)) {
    if (dateIntervalsOverlap(reservation, { checkIn, checkOut })) {
      reservation.roomNumbers.forEach((roomNumber) => bookedRoomNumbers.add(roomNumber));
    }
  }

  const roomNightQuery = RoomNight.find({
    propertyId: property.id,
    night: { $gte: checkIn, $lt: checkOut }
  }).select("roomNumber");
  if (session) roomNightQuery.session(session);
  const roomNights = await roomNightQuery.lean();
  roomNights.forEach(({ roomNumber }) => bookedRoomNumbers.add(roomNumber));

  const bookingQuery = Booking.find({
    propertyId: property.id,
    checkIn: { $lt: checkOut },
    checkOut: { $gt: checkIn },
    status: { $in: ["PENDING", "CONFIRMED"] }
  }).select("rooms roomNumbers checkIn checkOut");
  if (session) bookingQuery.session(session);
  const existing = await bookingQuery.lean();
  for (const booking of existing) {
    if (!dateIntervalsOverlap(booking, { checkIn, checkOut })) continue;
    const roomNumbers = booking.roomNumbers?.length
      ? booking.roomNumbers
      : property.roomNumbers.slice(0, booking.rooms);
    roomNumbers.forEach((roomNumber) => bookedRoomNumbers.add(roomNumber));
  }

  return property.roomNumbers.filter((roomNumber) => !bookedRoomNumbers.has(roomNumber));
}

function reservationConflict(message) {
  const error = new Error(message);
  error.status = 409;
  return error;
}

app.get("/api/health", (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({
    status: connected ? "ok" : "unavailable",
    database: connected ? "mongodb" : "disconnected"
  });
});

app.get("/api/properties", async (req, res, next) => {
  try {
    const { location = "", guests = "1", checkIn = dateOffset(1), checkOut = dateOffset(2) } = req.query;
    const dateError = validateStayDates(checkIn, checkOut);
    if (dateError) return res.status(400).json({ message: dateError });
    const guestCount = Number(guests);
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 10) {
      return res.status(400).json({ message: "Choose between 1 and 10 guests." });
    }

    const stays = searchProperties(String(location));
    const available = await Promise.all(stays.map(async (property) => {
      const { roomNumbers, ...publicProperty } = property;
      const nightlyRates = calculateNightlyRates(property.price, checkIn, checkOut);
      return {
        ...publicProperty,
        availableRooms: (await getAvailableRoomNumbers(property, checkIn, checkOut)).length,
        averageNightlyRate: Math.round(calculateStayTotal(nightlyRates) / nightlyRates.length),
        stayTotal: calculateStayTotal(nightlyRates)
      };
    }));
    const results = available.filter((property) => property.availableRooms > 0);
    res.json({
      count: results.length,
      nights: nightsBetween(checkIn, checkOut),
      properties: results
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/properties/:id", (req, res) => {
  const property = getPropertyById(req.params.id);
  if (!property) return res.status(404).json({ message: "Stay not found" });
  const { roomNumbers, ...publicProperty } = property;
  res.json(publicProperty);
});

app.get("/api/availability", async (req, res, next) => {
  try {
    const { propertyId, checkIn, checkOut } = req.query;
    const dateError = validateStayDates(checkIn, checkOut);
    if (dateError) return res.status(400).json({ message: dateError });
    const property = getPropertyById(propertyId);
    if (!property) return res.status(404).json({ message: "Stay not found" });

    const availableRoomNumbers = await getAvailableRoomNumbers(property, checkIn, checkOut);
    const nightlyRates = calculateNightlyRates(property.price, checkIn, checkOut);
    res.json({
      availableRooms: availableRoomNumbers.length,
      availableRoomNumbers,
      nights: nightsBetween(checkIn, checkOut),
      total: calculateStayTotal(nightlyRates),
      pricePerNight: property.price,
      averageNightlyRate: Math.round(calculateStayTotal(nightlyRates) / nightlyRates.length),
      nightlyRates
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/bookings", async (req, res, next) => {
  try {
    const {
      propertyId, guestName, email, phone, checkIn, checkOut,
      guests = 1, rooms = 1, roomNumbers
    } = req.body;
    const property = getPropertyById(propertyId);
    if (!property) return res.status(404).json({ message: "Stay not found" });
    if (!guestName?.trim() || !email?.trim() || !phone?.trim()) {
      return res.status(400).json({ message: "Please complete all guest details." });
    }
    const dateError = validateStayDates(checkIn, checkOut);
    if (dateError) return res.status(400).json({ message: dateError });

    const guestCount = Number(guests);
    const roomCount = Number(rooms);
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 10 ||
        !Number.isInteger(roomCount) || roomCount < 1 || roomCount > 5) {
      return res.status(400).json({ message: "Choose valid guest and room counts." });
    }

    const requestedRoomNumbers = [...new Set(Array.isArray(roomNumbers) ? roomNumbers.map(String) : [])];
    if (!Array.isArray(roomNumbers) || requestedRoomNumbers.length !== roomNumbers.length ||
        requestedRoomNumbers.length < 1 || requestedRoomNumbers.length > 5 ||
        Number(rooms) !== requestedRoomNumbers.length ||
        requestedRoomNumbers.some((roomNumber) => !property.roomNumbers.includes(roomNumber))) {
      return res.status(400).json({ message: "Choose between 1 and 5 different rooms." });
    }
    const nightlyRates = calculateNightlyRates(property.price, checkIn, checkOut);
    const bookingId = `SS-${randomUUID().slice(0, 8).toUpperCase()}`;
    const session = await mongoose.startSession();
    let booking;

    try {
      await session.withTransaction(async () => {
        const existingBookings = await Booking.find({
          propertyId,
          checkIn: { $lt: checkOut },
          checkOut: { $gt: checkIn },
          status: { $in: ["PENDING", "CONFIRMED"] }
        }).session(session).select("checkIn checkOut roomNumbers rooms").lean();
        const roomAlreadyReserved = existingBookings.some((existing) =>
          dateIntervalsOverlap(existing, { checkIn, checkOut }) &&
          (existing.roomNumbers?.length
            ? existing.roomNumbers
            : property.roomNumbers.slice(0, existing.rooms)
          ).some((roomNumber) => requestedRoomNumbers.includes(roomNumber))
        );
        if (roomAlreadyReserved) {
          throw reservationConflict("One of those rooms is already reserved for part of these dates.");
        }

        const availableRoomNumbers = await getAvailableRoomNumbers(property, checkIn, checkOut, session);
        if (requestedRoomNumbers.some((roomNumber) => !availableRoomNumbers.includes(roomNumber))) {
          throw reservationConflict("One of those rooms was just booked. Please choose different dates or rooms.");
        }

        const reservations = requestedRoomNumbers.flatMap((roomNumber) =>
          nightsInStay(checkIn, checkOut).map((night) => ({
            propertyId,
            roomNumber,
            night,
            bookingId
          }))
        );
        await RoomNight.insertMany(reservations, { session });

        const [createdBooking] = await Booking.create([{
          bookingId,
          propertyId,
          guestName: guestName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          checkIn,
          checkOut,
          guests: guestCount,
          rooms: requestedRoomNumbers.length,
          roomNumbers: requestedRoomNumbers,
          nightlyRates,
          total: calculateStayTotal(nightlyRates, requestedRoomNumbers.length),
          status: "PENDING"
        }], { session });
        booking = createdBooking.toObject();
      });
    } finally {
      await session.endSession();
    }

    res.status(201).json(booking);
  } catch (error) {
    if (error.code === 11000 || error.code === 112 || error.hasErrorLabel?.("TransientTransactionError")) {
      error.status = 409;
      error.message = "One of those rooms was just booked. Please choose different dates or rooms.";
    }
    next(error);
  }
});

app.get("/api/bookings/:bookingId", async (req, res, next) => {
  try {
    const booking = await Booking.findOne({ bookingId: req.params.bookingId }).lean();
    if (!booking) return res.status(404).json({ message: "Booking not found" });
    res.json(booking);
  } catch (error) {
    next(error);
  }
});

app.post("/api/bookings/:bookingId/confirm", async (req, res, next) => {
  let session;
  try {
    session = await mongoose.startSession();
    let booking;
    await session.withTransaction(async () => {
      const current = await Booking.findOne({ bookingId: req.params.bookingId }).session(session);
      if (!current) {
        const error = new Error("Booking not found");
        error.status = 404;
        throw error;
      }
      if (current.status === "CANCELLED") {
        const error = new Error("A cancelled booking cannot be confirmed.");
        error.status = 409;
        throw error;
      }
      if (current.status === "PENDING") {
        current.status = "CONFIRMED";
        await current.save({ session });
      }
      booking = current.toObject();
    });
    res.json(booking);
  } catch (error) {
    next(error);
  } finally {
    await session?.endSession();
  }
});

app.post("/api/bookings/:bookingId/cancel", async (req, res, next) => {
  let session;
  try {
    session = await mongoose.startSession();
    let booking;
    await session.withTransaction(async () => {
      const current = await Booking.findOne({ bookingId: req.params.bookingId }).session(session);
      if (!current) {
        const error = new Error("Booking not found");
        error.status = 404;
        throw error;
      }
      if (current.status === "CANCELLED") {
        booking = current.toObject();
        return;
      }
      if (!["PENDING", "CONFIRMED"].includes(current.status)) {
        const error = new Error("This booking cannot be cancelled.");
        error.status = 409;
        throw error;
      }

      await RoomNight.deleteMany({ bookingId: current.bookingId }, { session });
      current.status = "CANCELLED";
      await current.save({ session });
      booking = current.toObject();
    });
    res.json(booking);
  } catch (error) {
    next(error);
  } finally {
    await session?.endSession();
  }
});

app.use((error, req, res, next) => {
  const status = error.status || 500;
  if (status >= 500) console.error("API request failed:", error);
  res.status(status).json({
    message: status === 409 || status === 404
      ? error.message
      : "Something went wrong. Please try again."
  });
});

const port = process.env.PORT || 5000;
connectDatabase()
  .then(() => app.listen(port, () => {
    console.log(`Serene Stays API running at http://localhost:${port}`);
  }))
  .catch((error) => {
    console.error("MongoDB connection required to start API:", error.message);
    process.exitCode = 1;
  });
