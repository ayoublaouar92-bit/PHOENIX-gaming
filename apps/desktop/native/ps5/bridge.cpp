#include <libchiaking/chiaki_ng.hpp>
#include <libchiaking/platform/default.hpp>
#include <libchiaking/testing/in_memory_console_store.hpp>
#include <libchiaking/testing/in_memory_credential_store.hpp>
#include <libchiaking/testing/in_memory_record_store.hpp>

#include <algorithm>
#include <exception>
#include <memory>
#include <mutex>
#include <span>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
#include <windows.h>
#include <wincred.h>
#include <array>
#include <cstring>
#include <deque>
#include <atomic>
#include <unordered_map>
#include <chrono>

#if defined(_WIN32)
#define NOXUS_EXPORT extern "C" __declspec(dllexport)
#else
#define NOXUS_EXPORT extern "C"
#endif

namespace {

std::string json_escape(const std::string& value);

using Keys = libchiaking::consoles::PairingKeys;
using KeyBlob = std::array<unsigned char, 12 + Keys::registration_key_size + Keys::remote_play_key_size>;

std::string credential_name(const std::string& mac) {
  return "NoxusArena/RemotePlay/" + mac;
}

bool has_pairing(const std::string& mac) {
  PCREDENTIALA saved = nullptr;
  if (!CredReadA(credential_name(mac).c_str(), CRED_TYPE_GENERIC, 0, &saved)) return false;
  const bool valid = saved->CredentialBlobSize == sizeof(KeyBlob);
  CredFree(saved);
  return valid;
}

class EmptyDatacenterStore final : public libchiaking::play::DatacenterStore {
 public:
  auto load(libchiaking::catalog::ServiceGeneration)
      -> libchiaking::Expected<
          std::vector<libchiaking::play::DatacenterMeasurement>, Error> override {
    return std::vector<libchiaking::play::DatacenterMeasurement>{};
  }

  auto save(libchiaking::catalog::ServiceGeneration,
            std::span<const libchiaking::play::DatacenterMeasurement>)
      -> libchiaking::Expected<void, Error> override {
    return {};
  }
};

class Preview final : public libchiaking::media::MediaSink, public libchiaking::play::SessionEvents {
 public:
  std::mutex mutex;
  std::deque<std::vector<std::byte>> frames;
  std::vector<std::byte> header;
  std::atomic_bool ended{false};
  void on_state(libchiaking::play::SessionState) override {}
  void on_ended(const libchiaking::play::Outcome&) override { ended = true; }
  void on_stream_description(const libchiaking::media::StreamDescription&) override {}
  void on_video_gap() override {}
  void on_feedback(const libchiaking::controllers::ControllerFeedback&) override {}
  libchiaking::media::AudioResult on_audio(const libchiaking::media::AudioUnit&) override { return {}; }
  libchiaking::media::VideoResult on_video(const libchiaking::media::VideoUnit& unit) override {
    using libchiaking::media::VideoVerdict;
    if (unit.hevc()) return {VideoVerdict::format_failed};
    auto bytes = unit.frame().bytes();
    if (unit.profile_changed()) header.assign(unit.profile_header().begin(), unit.profile_header().end());
    if (unit.frame().profile_header()) {
      header.assign(bytes.begin(), bytes.end());
      return {};
    }
    std::unique_lock lock(mutex, std::try_to_lock);
    if (!lock || frames.size() >= 16 || bytes.size()+header.size() > 2097152) return {VideoVerdict::dropped};
    // Repeat parameter sets so a new decoder can start at any subsequent IDR.
    auto& frame = frames.emplace_back(header);
    frame.insert(frame.end(), bytes.begin(), bytes.end());
    return {};
  }
};
class Runtime {
 public:
  Runtime()
      : console_store_(platform_.threading()),
        credential_store_(platform_.threading()),
        record_store_(platform_.threading()) {
    auto opened = libchiaking::ChiakiNg::open(
        platform_.factory(),
        {credential_store_, console_store_, datacenter_store_, nullptr,
         record_store_});
    if (!opened) {
      throw std::runtime_error("libchiaking could not initialize its platform");
    }
    client_ = std::make_unique<libchiaking::ChiakiNg>(std::move(*opened));
  }

  ~Runtime() {
    stop_preview(); stop_source_.request_stop();
    if (discovery_thread_.joinable()) discovery_thread_.join();
  }

  libchiaking::ChiakiNg& client() { return *client_; }

  int pair(const char* mac, const char* account_text, const char* digits) {
    using namespace libchiaking;
    auto id = consoles::HardwareId::parse(mac);
    auto account = AccountId::from_base64(account_text);
    auto pin = consoles::PairingPin::parse(digits);
    if (!id || !account || !account->value() || !pin) return 1;
    auto target = client_->consoles().find(*id);
    if (!target || target->presence() != consoles::Presence::ready) return 2;
    auto user = client_->users().add_home_user(*account, "Noxus");
    if (!user) return 1;
    auto paired = client_->consoles().pair_at_home(**user, *target, std::move(*pin), stop_source_.token());
    if (!paired) return paired.error().reason == consoles::PairingFailure::Reason::refused ? 3 : 4;
    if ((*paired)->hardware_id() != *id) return 4;
    auto row = console_store_.pairing(*account, *id);
    if (!row) return 5;
    KeyBlob blob{};
    auto bytes = account->bytes();
    auto kind = row->keys.key_type();
    std::memcpy(blob.data(), bytes.data(), 8);
    std::memcpy(blob.data()+8, &kind, 4);
    std::memcpy(blob.data()+12, row->keys.registration_key().data(), Keys::registration_key_size);
    std::memcpy(blob.data()+12+Keys::registration_key_size, row->keys.remote_play_key().data(), Keys::remote_play_key_size);
    auto name = credential_name(id->text());
    CREDENTIALA entry{};
    entry.Type = CRED_TYPE_GENERIC;
    entry.TargetName = name.data();
    entry.Persist = CRED_PERSIST_LOCAL_MACHINE;
    entry.CredentialBlob = blob.data();
    entry.CredentialBlobSize = static_cast<DWORD>(blob.size());
    const bool saved = CredWriteA(&entry, 0);
    SecureZeroMemory(blob.data(), blob.size());
    return saved ? 0 : 5;
  }

  Preview preview;
  std::shared_ptr<libchiaking::play::Session> session;
  void stop_preview() {
    std::lock_guard stream_lock(stream_mutex_);
    stop_preview_unlocked();
  }
  int start_stream_preview(const char* mac, const char* ip) {
    using namespace libchiaking;
    if (session) return 1;
    auto id = consoles::HardwareId::parse(mac ? mac : "");
    if (!id || !ip || !*ip) return 2;
    // start_discovery appends /32 to each address itself.
    if (!start_discovery(ip)) return 2;
    // Each stream owns a separate ChiakiNg/Play instance. Discover the target
    // in that instance before restoring its pairing and opening Remote Play.
    for (int attempt = 0; attempt < 150; ++attempt) {
      auto target = client_->consoles().find(*id);
      if (target && target->presence() == consoles::Presence::ready)
        return start_preview(mac);
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    return 2;
  }
  int read_preview(unsigned char* dest, int capacity) {
    std::lock_guard stream_lock(stream_mutex_);
    if (!session || !dest || capacity <= 0) return -1;
    std::lock_guard queue_lock(preview.mutex);
    if (preview.frames.empty()) return preview.ended ? -1 : 0;
    auto& frame = preview.frames.front();
    if (frame.size() > static_cast<std::size_t>(capacity)) return -1;
    const int size = static_cast<int>(frame.size());
    std::memcpy(dest, frame.data(), size);
    preview.frames.pop_front();
    return size;
  }
  int input_preview(int buttons, int triggers, int lx, int ly, int rx, int ry) {
    using namespace libchiaking::controllers;
    std::lock_guard stream_lock(stream_mutex_);
    if (!session) return 0;
    ControllerState state{};
    state.buttons = buttons & ControllerState::button_mask;
    state.l2 = (triggers & 1) ? 255 : 0;
    state.r2 = (triggers & 2) ? 255 : 0;
    state.left_x = lx;
    state.left_y = ly;
    state.right_x = rx;
    state.right_y = ry;
    try { return session->controllers().send(SeatNumber::first(), state) ? 1 : 0; }
    catch (...) { return 0; }
  }
 private:
  void stop_preview_unlocked() {
    if (session) { session->leave(); session.reset(); }
    std::lock_guard lock(preview.mutex);
    preview.frames.clear();
    preview.header.clear();
    preview.ended = false;
  }
 public:
  int start_preview(const char* mac) {
    using namespace libchiaking;
    if (session) return 1;
    auto id = consoles::HardwareId::parse(mac);
    auto target = id ? client_->consoles().find(*id) : nullptr;
    if (!target || target->presence() != consoles::Presence::ready) return 2;
    PCREDENTIALA stored = nullptr;
    if (!CredReadA(credential_name(mac).c_str(), CRED_TYPE_GENERIC, 0, &stored)) return 3;
    std::unique_ptr<void, decltype(&CredFree)> guard(stored, CredFree);
    if (stored->CredentialBlobSize != sizeof(KeyBlob)) return 3;
    auto bytes = reinterpret_cast<const std::byte*>(stored->CredentialBlob);
    auto account = AccountId::from_bytes(std::span<const std::byte,8>(bytes,8));
    unsigned kind;
    std::memcpy(&kind, bytes+8, sizeof(kind));
    auto keys = Keys::create(std::span<const std::byte,Keys::registration_key_size>(bytes+12, Keys::registration_key_size),
      std::span<const std::byte,Keys::remote_play_key_size>(bytes+12+Keys::registration_key_size, Keys::remote_play_key_size), kind);
    if (!keys) return 3;
    auto user = client_->users().find(account);
    if (!user) {
      auto added = client_->users().add_home_user(account,"Noxus");
      if (!added) return 3;
      user = *added;
    }
    if (!console_store_.pairing(account,*id)) {
      if (!console_store_.save(consoles::SavedConsole{*id,target->firmware(),consoles::ConsoleName::of(target->generation()),target->last_address()}) ||
          !console_store_.save(consoles::SavedPairing{account,*id,std::move(*keys)}) ||
          !client_->consoles().remember_saved()) return 3;
      target = client_->consoles().find(*id);
    }
    auto started = client_->play().start_on_console(user,target,{},preview,preview);
    if (!started) {
      const auto& refusal = started.error();
      if (const auto unreachable = refusal.unreachable())
        return 20 + static_cast<int>(*unreachable);
      return 10 + static_cast<int>(refusal.kind());
    }
    session = *started;
    return 0;
  }
  bool start_discovery(const char* addresses) {
    std::lock_guard lock(discovery_mutex_);
    if (discovery_thread_.joinable()) return true;
    stop_source_ = libchiaking::platform::StopSource{};
    discovery_error_.clear();
    std::istringstream input(addresses ? addresses : "");
    std::vector<std::string> targets;
    for (std::string ip; input >> ip;) targets.push_back(ip + "/32");
    auto ranges = libchiaking::consoles::SearchRanges::parse(targets, !targets.empty());
    if (!ranges) throw std::runtime_error("Invalid discovery targets.");
    discovery_thread_ = std::thread([this, ranges = std::move(*ranges)] {
      class Watcher final : public libchiaking::consoles::NetworkWatcher {
       public:
        explicit Watcher(Runtime& owner) : owner_(owner) {}
        void on_view(const libchiaking::consoles::NetworkView& view) override {
          std::ostringstream json;
          json << "{\"searching\":true,\"networkAvailable\":"
               << (view.network_available ? "true" : "false")
               << ",\"permissionDenied\":"
               << (view.permission_denied ? "true" : "false")
               << ",\"visited\":" << view.visited
               << ",\"targets\":" << view.targets
               << ",\"devices\":[";
          bool first = true;
          for (const auto& console : view.nearby) {
            if (console->generation() != libchiaking::consoles::Generation::ps5)
              continue;
            if (!first) json << ',';
            first = false;
            const auto address = console->last_address();
            json << "{\"name\":\"" << json_escape(console->name())
                 << "\",\"ip\":\""
                 << json_escape(address ? address->text() : std::string{})
                 << "\",\"mac\":\"" << console->hardware_id().text()
                 << "\",\"paired\":"
                 << (has_pairing(console->hardware_id().text()) ? "true" : "false") << '}';
          }
          json << "]}";
          std::lock_guard lock(owner_.snapshot_mutex_);
          owner_.snapshot_ = json.str();
        }
       private:
        Runtime& owner_;
      } watcher(*this);

      auto result = client_->consoles().find_on_my_network(
          ranges, watcher, stop_source_.token());
      if (!result && !stop_source_.stop_requested()) {
        std::lock_guard lock(snapshot_mutex_);
        discovery_error_ = "The PS5 local-network search could not start.";
      }
    });
    return true;
  }

  std::string snapshot() {
    std::lock_guard lock(snapshot_mutex_);
    std::string result = snapshot_;
    if (!discovery_error_.empty()) {
      result = "{\"searching\":false,\"networkAvailable\":false,"
               "\"permissionDenied\":false,\"visited\":0,\"targets\":0,"
               "\"devices\":[],\"error\":\"" +
               json_escape(discovery_error_) + "\"}";
    }
    return result;
  }

 private:
  libchiaking::platform::DefaultPlatform platform_;
  libchiaking::testing::InMemoryConsoleStore console_store_;
  libchiaking::testing::InMemoryCredentialStore credential_store_;
  libchiaking::testing::InMemoryRecordStore record_store_;
  EmptyDatacenterStore datacenter_store_;
  std::unique_ptr<libchiaking::ChiakiNg> client_;
  std::mutex discovery_mutex_;
  std::mutex stream_mutex_;
  std::mutex snapshot_mutex_;
  libchiaking::platform::StopSource stop_source_;
  std::thread discovery_thread_;
  std::string snapshot_{
      "{\"searching\":false,\"networkAvailable\":false,"
      "\"permissionDenied\":false,\"visited\":0,\"targets\":0,"
      "\"devices\":[]}"};
  std::string discovery_error_;
};

std::mutex g_mutex;
std::shared_ptr<Runtime> g_runtime;
std::unordered_map<int, std::shared_ptr<Runtime>> g_streams;
std::unordered_map<int, std::string> g_stream_errors;
std::string g_error;

std::string json_escape(const std::string& value) {
  std::string result;
  result.reserve(value.size() + 8);
  for (const unsigned char c : value) {
    switch (c) {
      case '"': result += "\\\""; break;
      case '\\': result += "\\\\"; break;
      case '\n': result += "\\n"; break;
      case '\r': result += "\\r"; break;
      case '\t': result += "\\t"; break;
      default:
        if (c >= 0x20) result += static_cast<char>(c);
        break;
    }
  }
  return result;
}

}  // namespace

NOXUS_EXPORT int noxus_ps5_initialize() {
  std::lock_guard lock(g_mutex);
  if (g_runtime) return 1;
  try {
    g_runtime = std::make_shared<Runtime>();
    g_error.clear();
    return 1;
  } catch (const std::exception& error) {
    g_runtime.reset();
    g_error = error.what();
    return 0;
  } catch (...) {
    g_runtime.reset();
    g_error = "Unknown native PS5 client initialization error";
    return 0;
  }
}

NOXUS_EXPORT const char* noxus_ps5_last_error() {
  std::lock_guard lock(g_mutex);
  return g_error.c_str();
}

NOXUS_EXPORT int noxus_ps5_client_ready() {
  std::lock_guard lock(g_mutex);
  return g_runtime ? 1 : 0;
}

NOXUS_EXPORT int noxus_ps5_pair(const char* mac, const char* account, const char* digits) {
  // Electron holds the runtime until every outstanding pairing call returns.
  try {
    std::shared_ptr<Runtime> active;
    { std::lock_guard lock(g_mutex); active = g_runtime; }
    return active ? active->pair(mac, account, digits) : 4;
  }
  catch (...) { return 4; }
}

NOXUS_EXPORT int noxus_ps5_search_stations(const char* addresses) {
  std::lock_guard lock(g_mutex);
  if (!g_runtime) {
    g_error = "Initialize the Noxus PS5 client first.";
    return 0;
  }
  try {
    return g_runtime->start_discovery(addresses) ? 1 : 0;
  } catch (const std::exception& error) {
    g_error = error.what();
    return 0;
  }
}

NOXUS_EXPORT const char* noxus_ps5_discovery_snapshot() {
  thread_local std::string snapshot;
  std::lock_guard lock(g_mutex);
  snapshot = g_runtime ? g_runtime->snapshot()
                       : "{\"searching\":false,\"networkAvailable\":false,"
                         "\"permissionDenied\":false,\"visited\":0,"
                         "\"targets\":0,\"devices\":[],"
                         "\"error\":\"Client is not initialized.\"}";
  return snapshot.c_str();
}

NOXUS_EXPORT void noxus_ps5_shutdown() {
  std::lock_guard lock(g_mutex);
  for (auto& [_, runtime] : g_streams) runtime->stop_preview();
  g_streams.clear();
  g_runtime.reset();
}

NOXUS_EXPORT int noxus_preview_start(int token, const char* mac, const char* ip) {
  std::shared_ptr<Runtime> stream;
  try {
    stream = std::make_shared<Runtime>();
  } catch (const std::exception& error) {
    std::lock_guard lock(g_mutex);
    g_stream_errors[token] = std::string("Could not create a separate PS5 client: ") + error.what();
    return 30;
  } catch (...) {
    std::lock_guard lock(g_mutex);
    g_stream_errors[token] = "Could not create a separate PS5 client (unknown native error).";
    return 30;
  }
  try {
    {
      std::lock_guard lock(g_mutex);
      if (g_streams.contains(token)) return 1;
      g_streams.emplace(token, stream);
    }
    const int code = stream->start_stream_preview(mac, ip);
    if (code) {
      std::lock_guard lock(g_mutex);
      g_streams.erase(token);
      return code;
    }
    return 0;
  } catch (const std::exception& error) {
    std::lock_guard lock(g_mutex);
    g_streams.erase(token);
    g_stream_errors[token] = std::string("The separate PS5 client threw an error while starting: ") + error.what();
    return 31;
  } catch (...) {
    std::lock_guard lock(g_mutex);
    g_streams.erase(token);
    g_stream_errors[token] = "The separate PS5 client threw an unknown error while starting.";
    return 31;
  }
}
NOXUS_EXPORT const char* noxus_preview_take_error(int token) {
  thread_local std::string error;
  std::lock_guard lock(g_mutex);
  auto it = g_stream_errors.find(token);
  error = it == g_stream_errors.end() ? std::string{} : std::move(it->second);
  if (it != g_stream_errors.end()) g_stream_errors.erase(it);
  return error.c_str();
}
NOXUS_EXPORT int noxus_preview_read(int token, unsigned char* dest, int capacity) {
  std::shared_ptr<Runtime> stream;
  { std::lock_guard lock(g_mutex); auto it = g_streams.find(token); if (it != g_streams.end()) stream = it->second; }
  return stream ? stream->read_preview(dest, capacity) : -1;
}
NOXUS_EXPORT void noxus_preview_stop(int token) {
  std::shared_ptr<Runtime> stream;
  { std::lock_guard lock(g_mutex); auto it = g_streams.find(token); if (it != g_streams.end()) { stream = it->second; g_streams.erase(it); } }
  if (stream) stream->stop_preview();
}
NOXUS_EXPORT int noxus_preview_input(int token, int buttons, int triggers, int lx, int ly, int rx, int ry) {
  std::shared_ptr<Runtime> stream;
  { std::lock_guard lock(g_mutex); auto it = g_streams.find(token); if (it != g_streams.end()) stream = it->second; }
  return stream ? stream->input_preview(buttons, triggers, lx, ly, rx, ry) : 0;
}
