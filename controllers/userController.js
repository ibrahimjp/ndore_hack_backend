import validator from "validator";
import bcrypt from "bcrypt";
import userModel from "../models/userModel.js";
import doctorModel from "../models/doctorModel.js";
import jwt from "jsonwebtoken";
import { v2 as cloudinary } from "cloudinary";
import appointmentModel from "../models/appointmentModel.js";
import chatModel from "../models/chatModel.js";

const MAX_USERS = 100;

// API to register user
const registerUser = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please fill in all required fields.",
      });
    }

    if (!validator.isEmail(email)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters long.",
      });
    }

    // check total user count
    const userCount = await userModel.countDocuments();
    if (userCount >= MAX_USERS) {
      return res.status(403).json({
        success: false,
        message: `User limit of ${MAX_USERS} reached. No more registrations allowed.`,
      });
    }

    // check if email already exists
    const existingUser = await userModel.findOne({ email });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message:
          "This email address is already in use. Please use a different one.",
      });
    }

    // hashing user password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const userData = {
      name,
      email,
      password: hashedPassword,
    };

    const newUser = new userModel(userData);
    const user = await newUser.save();

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET);

    res.status(201).json({
      success: true,
      token,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API for user login
const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await userModel.findOne({ email });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found with this email.",
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Wrong password.",
      });
    }

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET);

    res.status(200).json({
      success: true,
      token,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get user details
const getUserProfile = async (req, res) => {
  try {
    const { userId } = req.user;
    const userData = await userModel.findById(userId).select("-password");

    res.status(200).json({
      success: true,
      userData,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

//API for update user profile
const updateUserProfile = async (req, res) => {
  try {
    const { userId } = req.user;
    const { name, phone, address, dob, gender } = req.body;
    const imgFile = req.file;

    if (!name || !phone || !address || !dob || !gender) {
      return res.status(404).json({
        success: false,
        message: "User data is missing.",
      });
    }

    const userData = {
      name,
      phone,
      address: JSON.parse(address),
      dob,
      gender,
    };

    await userModel.findByIdAndUpdate(userId, userData);

    if (imgFile) {
      //upload img to cloudinary
      const imgUpload = await cloudinary.uploader.upload(imgFile.path, {
        resource_type: "image",
      });

      const imgURL = imgUpload.secure_url;

      await userModel.findByIdAndUpdate(userId, { image: imgURL });
    }

    res.status(200).json({
      success: true,
      message: "User profile updated.",
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to book an appointment
const bookAppointment = async (req, res) => {
  try {
    const { userId } = req.user;
    const { docId, slotDate, slotTime } = req.body;

    const docData = await doctorModel.findById(docId).select("-password");

    if (!docData) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found.",
      });
    }

    if (!docData.available) {
      return res.status(404).json({
        success: false,
        message: "Doctor not available. Please choose another doctor.",
      });
    }

    // Check if slot is in available_slots
    const availableSlots = docData.available_slots || {};
    const slotsForDate = availableSlots[slotDate] || [];
    
    if (!slotsForDate.includes(slotTime)) {
      return res.status(400).json({
        success: false,
        message: "This slot is not available for booking.",
      });
    }

    // Check if slot is already booked
    let slots_booked = docData.slots_booked || {};
    if (slots_booked[slotDate] && slots_booked[slotDate].includes(slotTime)) {
      return res.status(400).json({
        success: false,
        message: "This slot is already booked.",
      });
    }

    // Remove from available_slots and add to slots_booked
    const updatedAvailableSlots = { ...availableSlots };
    updatedAvailableSlots[slotDate] = slotsForDate.filter(slot => slot !== slotTime);
    if (updatedAvailableSlots[slotDate].length === 0) {
      delete updatedAvailableSlots[slotDate];
    }

    if (!slots_booked[slotDate]) {
      slots_booked[slotDate] = [];
    }
    slots_booked[slotDate].push(slotTime);

    const userData = await userModel.findById(userId).select("-password");

    delete docData.slots_booked;
    delete docData.available_slots;

    const appointmentData = {
      userId: String(userId),
      docId: String(docId),
      userData,
      docData,
      amount: docData.fees,
      slotTime,
      slotDate,
      date: Date.now(),
    };

    const newAppointment = new appointmentModel(appointmentData);
    await newAppointment.save();

    // Update doctor's available_slots and slots_booked
    await doctorModel.findByIdAndUpdate(docId, { 
      available_slots: updatedAvailableSlots,
      slots_booked 
    });

    res.status(200).json({
      success: true,
      message: "Appointment booked successfully.",
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get all appointments of a user
const listAppointment = async (req, res) => {
  try {
    const { userId } = req.user;
    const appointments = await appointmentModel.find({ userId });

    res.status(200).json({
      success: true,
      appointments,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to cancel an appointment
const cancelAppointment = async (req, res) => {
  try {
    const { userId } = req.user;
    const { appointmentId } = req.body;

    const appointmentData = await appointmentModel.findById(appointmentId);
    if (!appointmentData) {
      return res.status(404).json({
        success: false,
        message: "Appointment not found.",
      });
    }

    // verify appointment user
    if (appointmentData.userId.toString() !== userId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to cancel this appointment.",
      });
    }

    // cancel appointment
    await appointmentModel.findByIdAndUpdate(appointmentId, {
      cancelled: true,
    });

    //releasing doctor slot
    const { docId, slotDate, slotTime } = appointmentData;
    const doctorData = await doctorModel.findById(docId).select("-password");
    if (doctorData) {
      let slots_booked = doctorData.slots_booked;
      if (slots_booked[slotDate]) {
        slots_booked[slotDate] = slots_booked[slotDate].filter(
          (time) => time !== slotTime
        );

        await doctorModel.findByIdAndUpdate(docId, { slots_booked });
      }
    }

    res.status(200).json({
      success: true,
      message: "Appointment cancelled.",
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to make payment of an appointment
const makePayment = async (req, res) => {
  try {
    const { userId } = req.user;
    const { appointmentId } = req.body;

    const appointmentData = await appointmentModel.findById(appointmentId);

    if (!appointmentData) {
      return res.status(404).json({
        success: false,
        message: "Appointment not found.",
      });
    }

    if (appointmentData.cancelled) {
      return res.status(400).json({
        success: false,
        message: "Appointment cancelled.",
      });
    }

    if (appointmentData.payment) {
      return res.status(400).json({
        success: false,
        message: "Payment already completed.",
      });
    }

    // verify appointment user
    if (appointmentData.userId.toString() !== userId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to make payment for this appointment.",
      });
    }

    // Mark appointment as paid
    appointmentData.payment = true;
    await appointmentData.save();

    res.status(200).json({
      success: true,
      message: "Payment successful.",
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to send a message to a doctor
const sendMessage = async (req, res) => {
  try {
    const { userId } = req.user;
    const { docId, message } = req.body;

    if (!docId || !message) {
      return res.status(400).json({
        success: false,
        message: "Doctor ID and message are required.",
      });
    }

    // Verify doctor exists
    const doctor = await doctorModel.findById(docId).select("-password");
    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found.",
      });
    }

    // Create chat message
    const chatData = {
      userId,
      docId,
      message: message.trim(),
      sender: "user",
    };

    const newChat = new chatModel(chatData);
    const chat = await newChat.save();

    res.status(200).json({
      success: true,
      message: "Message sent successfully.",
      chat,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get chat history (all conversations)
const getChatHistory = async (req, res) => {
  try {
    const { userId } = req.user;

    // Get all unique doctor IDs the user has chatted with
    const chats = await chatModel.find({ userId }).sort({ timestamp: -1 });
    
    // Group by doctor ID and get the latest message for each conversation
    const conversationsMap = new Map();
    
    for (const chat of chats) {
      if (!conversationsMap.has(chat.docId)) {
        const doctor = await doctorModel.findById(chat.docId).select("name email image speciality");
        conversationsMap.set(chat.docId, {
          docId: chat.docId,
          doctor: doctor?.name || "Unknown Doctor",
          specialty: doctor?.speciality || "",
          avatar: doctor?.image || "",
          lastMessage: chat.message,
          lastMessageTime: chat.timestamp,
          unread: 0, // Can be enhanced later to track unread messages
        });
      }
    }

    const conversations = Array.from(conversationsMap.values());

    res.status(200).json({
      success: true,
      conversations,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get messages with a specific doctor
const getDoctorMessages = async (req, res) => {
  try {
    const { userId } = req.user;
    const { docId } = req.params;

    if (!docId) {
      return res.status(400).json({
        success: false,
        message: "Doctor ID is required.",
      });
    }

    // Verify doctor exists
    const doctor = await doctorModel.findById(docId).select("-password");
    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found.",
      });
    }

    // Get all messages between user and doctor
    const messages = await chatModel
      .find({
        userId,
        docId,
      })
      .sort({ timestamp: 1 });

    res.status(200).json({
      success: true,
      messages,
      doctor: {
        _id: doctor._id,
        name: doctor.name,
        email: doctor.email,
        image: doctor.image,
        speciality: doctor.speciality,
      },
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// API to get upcoming appointments
const getUpcomingAppointments = async (req, res) => {
  try {
    const { userId } = req.user;

    // Get all appointments that are not cancelled, not completed
    const appointments = await appointmentModel.find({
      userId,
      cancelled: false,
      isCompleted: false,
    });

    // Get today's date at midnight for comparison
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Helper function to parse date string
    const parseDate = (dateString) => {
      if (!dateString) return null;
      
      try {
        // Try parsing as ISO date first
        let date = new Date(dateString);
        
        // If invalid, try parsing as YYYY-MM-DD format
        if (isNaN(date.getTime()) && typeof dateString === 'string') {
          const parts = dateString.split('-');
          if (parts.length === 3) {
            const year = parseInt(parts[0], 10);
            const month = parseInt(parts[1], 10) - 1; // Month is 0-indexed
            const day = parseInt(parts[2], 10);
            
            if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
              date = new Date(year, month, day);
            }
          }
        }
        
        return isNaN(date.getTime()) ? null : date;
      } catch (error) {
        return null;
      }
    };

    // Filter appointments that are upcoming (slotDate is in the future or today)
    const upcomingAppointments = appointments.filter((appointment) => {
      try {
        const appointmentDate = parseDate(appointment.slotDate);
        
        if (!appointmentDate) {
          // If we can't parse the date, include it anyway (better to show than hide)
          return true;
        }
        
        appointmentDate.setHours(0, 0, 0, 0);
        // If appointment date is today or in the future
        return appointmentDate >= today;
      } catch (error) {
        // If date parsing fails, include it anyway (better to show than hide)
        return true;
      }
    });

    // Sort by date (earliest first)
    upcomingAppointments.sort((a, b) => {
      try {
        const dateA = parseDate(a.slotDate);
        const dateB = parseDate(b.slotDate);
        
        if (!dateA || !dateB) {
          return 0; // If either date is invalid, don't change order
        }
        
        if (dateA.getTime() === dateB.getTime()) {
          // If same date, sort by time
          return (a.slotTime || "").localeCompare(b.slotTime || "");
        }
        return dateA - dateB;
      } catch (error) {
        return 0;
      }
    });

    res.status(200).json({
      success: true,
      upcomingAppointments,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

export {
  registerUser,
  loginUser,
  getUserProfile,
  updateUserProfile,
  bookAppointment,
  listAppointment,
  cancelAppointment,
  makePayment,
  sendMessage,
  getChatHistory,
  getDoctorMessages,
  getUpcomingAppointments,
};
